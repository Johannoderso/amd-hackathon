import json
from statistics import median
import time
from urllib.request import ProxyHandler, Request, build_opener

from advisor import token_usage

BENCHMARK_PROMPT = (
    'Write exactly eight numbered, one-sentence tips for organizing a student hackathon. '
    'Give one concrete example in each sentence. Do not add a heading.'
)
MIN_PRESSURE_SECONDS = 60
RUN_HISTORY_DAYS = 30
TEXT_RECIPES = {"llamacpp", "ryzenai-llm", "flm", "oga"}
NON_CHAT_LABELS = {"embeddings", "reranking", "image", "audio", "asr", "tts", "transcription"}


def lemonade_models(base):
    with build_opener(ProxyHandler({})).open(base + '/models', timeout=2) as response:
        models = json.load(response)['data']
    result = []
    for entry in models:
        name = entry.get('id')
        labels = set(entry.get('labels') or [])
        if entry.get('recipe') in TEXT_RECIPES and not labels.intersection(NON_CHAT_LABELS):
            labels.add('chat')
        capabilities = [label for label in ('chat', 'vision') if label in labels]
        if isinstance(name, str) and 0 < len(name) <= 150 and capabilities and entry.get('downloaded') is not False:
            result.append({'id': name, 'capabilities': capabilities})
    return result[:40]


def run_benchmark(base, model):
    payload = {
        'model': model, 'max_tokens': 160, 'temperature': 0,
        'messages': [{'role': 'user', 'content': BENCHMARK_PROMPT}],
        # Reasoning models can spend the whole budget before answering and return empty content.
        'chat_template_kwargs': {'enable_thinking': False},
    }
    request = Request(base + '/chat/completions', json.dumps(payload).encode(), {'Content-Type': 'application/json'})
    start = time.monotonic()
    usage = token_usage({})
    try:
        with build_opener(ProxyHandler({})).open(request, timeout=90) as response:
            result = json.load(response)
        success = bool(result['choices'][0]['message']['content'])
        usage = token_usage(result)
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        success = False
    return {'model': model, 'elapsed': time.monotonic() - start, 'success': success, **usage}


def init_runs(conn):
    conn.execute('''CREATE TABLE IF NOT EXISTS job_runs (
        id TEXT PRIMARY KEY, device TEXT NOT NULL, model TEXT NOT NULL, kind TEXT NOT NULL,
        finished REAL NOT NULL, elapsed REAL NOT NULL, success INTEGER NOT NULL,
        total_tokens INTEGER, output_tokens INTEGER, device_name TEXT
    )''')
    columns = {row[1] for row in conn.execute('PRAGMA table_info(job_runs)')}
    for column in ('total_tokens', 'output_tokens'):
        if column not in columns:
            conn.execute(f'ALTER TABLE job_runs ADD COLUMN {column} INTEGER')
    if 'device_name' not in columns:
        conn.execute('ALTER TABLE job_runs ADD COLUMN device_name TEXT')
    conn.execute('CREATE INDEX IF NOT EXISTS job_runs_finished ON job_runs(finished)')


def save_run(conn, run_id, device, model, kind, elapsed, success, total_tokens=None, output_tokens=None, device_name=None):
    conn.execute('''INSERT OR IGNORE INTO job_runs
        (id, device, model, kind, finished, elapsed, success, total_tokens, output_tokens, device_name)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
        (run_id, device, model, kind, time.time(), elapsed, success, total_tokens, output_tokens, device_name))


def activity_stats(conn, start, end, gap_limit):
    devices = {}

    def totals(device, name):
        return devices.setdefault((device, name), {'device': device, 'name': name, 'runs': 0, 'succeeded': 0,
            'token_reports': 0, 'total_tokens': None, 'system_wh': None, 'gpu_wh': None, 'benchmark_rates': []})

    runs = conn.execute('''SELECT device, device_name, kind, elapsed, success, total_tokens, output_tokens FROM job_runs
                           WHERE finished BETWEEN ? AND ?''', (start, end))
    for device, name, kind, elapsed, success, tokens, output in runs:
        row = totals(device, name)
        row['runs'] += 1
        row['succeeded'] += success
        if tokens is not None:
            row['token_reports'] += 1
            row['total_tokens'] = (row['total_tokens'] or 0) + tokens
        if kind == 'benchmark' and success and elapsed > 0 and output is not None:
            row['benchmark_rates'].append(output / elapsed)

    previous = {}
    readings = conn.execute('''SELECT device, json_extract(data, '$.name'), seen, json_extract(data, '$.watts'),
        json_extract(data, '$.gpus'), COALESCE(json_type(data, '$.simulation') = 'object', 0)
        FROM readings WHERE seen BETWEEN ? AND ? ORDER BY device, seen''', (start, end))
    for device, name, seen, watts, raw_gpus, simulated in readings:
        if simulated:
            previous.pop(device, None)
            continue
        power = {}
        if watts is not None and watts >= 0:
            power['system'] = watts
        for index, gpu in enumerate(json.loads(raw_gpus or '[]') or []):
            board = gpu.get('gpu_watts')
            if board is not None and board >= 0:
                power[(index, gpu.get('model'))] = board
        if device in previous:
            last_name, last_seen, last_power = previous[device]
            seconds = seen - last_seen
            if name == last_name and 0 < seconds <= gap_limit:
                for sensor in last_power.keys() & power.keys():
                    key = 'system_wh' if sensor == 'system' else 'gpu_wh'
                    row = totals(device, name)
                    row[key] = (row[key] or 0) + (last_power[sensor] + power[sensor]) * seconds / 7200
        previous[device] = (name, seen, power)

    for row in devices.values():
        rates = row.pop('benchmark_rates')
        row['benchmark_tokens_per_second'] = round(median(rates), 2) if rates else None
        row['benchmarks_with_rate'] = len(rates)
    return list(devices.values())


def run_stats(conn, start, end):
    groups = {}
    for device, model, kind, elapsed, success in conn.execute('''
        SELECT device, model, kind, elapsed, success FROM job_runs
        WHERE finished >= ? AND finished <= ?
    ''', (start, end)):
        group = groups.setdefault((device, model, kind), {'durations': [], 'failed': 0})
        if success:
            group['durations'].append(elapsed)
        else:
            group['failed'] += 1
    return [dict(device=device, model=model, kind=kind, succeeded=len(group['durations']),
                 failed=group['failed'], median_seconds=round(median(group['durations']), 2) if group['durations'] else None)
            for (device, model, kind), group in groups.items()]


def pressure(conn, start, end, thresholds, gap_limit):
    findings = []
    rows = conn.execute('''
        SELECT device, seen, json_type(data, '$.simulation') = 'object',
               json_extract(data, '$.cpu'), json_extract(data, '$.ram'),
               json_extract(data, '$.gpu'),
               100.0 * json_extract(data, '$.vram_used') / NULLIF(json_extract(data, '$.vram_total'), 0),
               json_extract(data, '$.temperature')
        FROM readings WHERE seen >= ? AND seen <= ? ORDER BY device, seen
    ''', (start, end))
    last = {}
    streaks = {}
    episodes = {}
    coverage = {}
    for device, seen, simulated, *values in rows:
        simulated = bool(simulated)
        for (metric, threshold), value in zip(thresholds.items(), values):
            key = (device, simulated, metric)
            previous_seen, previous_value, previous_simulated = last.get((device, metric), (seen, None, simulated))
            last[(device, metric)] = (seen, value, simulated)
            duration = seen - previous_seen
            comparable = (0 < duration <= gap_limit and simulated == previous_simulated
                          and value is not None and previous_value is not None)
            if comparable:
                coverage[key] = coverage.get(key, 0) + duration
            if not comparable or min(value, previous_value) < threshold:
                streaks.pop(key, None)
                continue
            previous_streak = streaks.get(key, 0)
            streak = streaks[key] = previous_streak + duration
            if streak >= MIN_PRESSURE_SECONDS:
                totals = episodes.setdefault(key, {'count': 0, 'seconds': 0, 'longest': 0})
                if previous_streak < MIN_PRESSURE_SECONDS:
                    totals['count'] += 1
                    totals['seconds'] += streak
                else:
                    totals['seconds'] += duration
                totals['longest'] = max(totals['longest'], streak)
    for (device, simulated, metric), totals in episodes.items():
        findings.append(dict(device=device, simulated=simulated, metric=metric, threshold=thresholds[metric],
                             episodes=totals['count'], seconds=round(totals['seconds']), longest=round(totals['longest']),
                             observed_seconds=round(coverage[(device, simulated, metric)])))
    return sorted(findings, key=lambda row: (-row['seconds'], row['device'], row['metric']))


def recommendations(nodes, runs, workload):
    required = {'vision'} if workload == 'vision' else {'chat', 'vision'}
    history = {(run['device'], run['model']): run for run in runs if run['kind'] == 'benchmark'}
    candidates = []
    for node in nodes:
        if not node['online'] or node.get('warning') or node.get('simulation'):
            continue
        for model in node.get('models') or []:
            if required.isdisjoint(model['capabilities']):
                continue
            run = history.get((node['id'], model['id'])) if workload == 'text' else None
            candidates.append(dict(device=node['id'], name=node['name'], model=model['id'],
                                   cpu=node.get('cpu'), ram=node.get('ram'), gpu=node.get('gpu'), benchmark=run))

    def rank(candidate):
        run = candidate['benchmark']
        readings = [candidate[key] for key in ('cpu', 'ram', 'gpu') if candidate[key] is not None]
        saturated = any((candidate[key] or 0) >= limit for key, limit in (('cpu', 85), ('ram', 90), ('gpu', 85)))
        failed = bool(run and run['failed'])
        timing = run['median_seconds'] if run and run['median_seconds'] is not None else float('inf')
        return saturated, failed, timing, max(readings, default=101), candidate['name'], candidate['model']

    return sorted(candidates, key=rank)
