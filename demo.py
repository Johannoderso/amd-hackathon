from dataclasses import dataclass
import json


@dataclass(frozen=True)
class Profile:
    name: str
    cpu: str
    gpu: str
    ram_gib: int
    vram_gib: int
    tokens_per_second: int
    idle_temp: int
    tier: str


PROFILES = {
    'laptop': Profile('AMD Ryzen 5 Laptop', 'AMD Ryzen 5', 'Radeon integrated graphics', 16, 4, 22, 52, 'Budget'),
    'desktop': Profile('AMD Ryzen 7 Desktop', 'AMD Ryzen 7', 'AMD Radeon RX graphics', 32, 12, 48, 57, 'Performance'),
    'workstation': Profile('AMD Ryzen 9 Workstation', 'AMD Ryzen 9', 'AMD Radeon RX high-end graphics', 64, 24, 90, 62, 'Workstation'),
}
PROFILES_LOAD = {'laptop': 24, 'desktop': 36, 'workstation': 28}
WORKLOADS = {'light': 2, 'standard': 6, 'heavy': 14}
THERMAL_LIMIT = 85
PLAN_SCHEMA = {
    'type': 'object', 'additionalProperties': False, 'required': ['tasks', 'draft'],
    'properties': {
        'tasks': {'type': 'array', 'minItems': 1, 'maxItems': 3, 'items': {
            'type': 'object', 'additionalProperties': False, 'required': ['title', 'profile'],
            'properties': {'title': {'type': 'string', 'minLength': 3, 'maxLength': 75},
                           'profile': {'type': 'string', 'enum': list(WORKLOADS)}},
        }},
        'draft': {'type': 'string', 'minLength': 10, 'maxLength': 450},
    },
}
PRESET = (
    'We have 20 minutes before the campus festival opens. Hall A is closed after a water leak. '
    '600 visitors are expected, Hall B holds 400 and the courtyard holds 300. Rain starts at 18:30. '
    'Extract the key facts for the team, compare the venue options, and draft a short action plan '
    'with a visitor announcement. Treat the brief as the only source.'
)
EXAMPLE_TASKS = (
    {'title': 'Extract the key facts', 'profile': 'light'},
    {'title': 'Compare venues and capacity', 'profile': 'standard'},
    {'title': 'Write the response plan and visitor alert', 'profile': 'heavy'},
)
EXAMPLE_DRAFT = (
    'Hall A is closed. Direct arrivals to Hall B and use the courtyard only while conditions permit. '
    'Hall B alone is 200 places short, so arrange overflow before 18:30 or stagger arrivals.'
)


def project_routes(tasks, incident=False):
    nodes = []
    for key, profile in PROFILES.items():
        temperature = 92 if incident and key == 'desktop' else profile.idle_temp
        nodes.append({'id': key, 'name': profile.name, 'cpu': profile.cpu, 'gpu': profile.gpu,
                      'ram_gib': profile.ram_gib, 'vram_gib': profile.vram_gib, 'tier': profile.tier,
                      'temperature': temperature, 'load': PROFILES_LOAD[key], 'blocked': temperature >= THERMAL_LIMIT})

    placements = []
    reserved = set()
    for task in tasks:
        needed = WORKLOADS[task['profile']]
        eligible = [node for node in nodes if not node['blocked'] and node['vram_gib'] >= needed]
        target = min(eligible, key=lambda node: (node['id'] in reserved, node['vram_gib'], node['load']), default=None)
        queued = target is not None and target['id'] in reserved
        if target:
            reserved.add(target['id'])
        placements.append({**task, 'vram_gib': needed, 'device': target['id'] if target else None, 'queued': queued})
    return {'nodes': nodes, 'tasks': placements}


def build_plan(tasks, draft, source):
    return {'source': source, 'draft': draft, 'normal': project_routes(tasks), 'incident': project_routes(tasks, True)}


def parse_plan(answer):
    cleaned = answer.strip()
    if cleaned.startswith('```'):
        cleaned = cleaned.partition('\n')[2].strip().removesuffix('```').strip()
    data = json.loads(cleaned)
    tasks, draft = data['tasks'], data['draft']
    if not isinstance(tasks, list) or not 1 <= len(tasks) <= 3 or not isinstance(draft, str) or not draft.strip():
        raise ValueError('Invalid plan')
    result = []
    for task in tasks:
        title, profile = task['title'], task['profile']
        if not isinstance(title, str) or not title.strip() or profile not in WORKLOADS:
            raise ValueError('Invalid task')
        result.append({'title': title.strip()[:100], 'profile': profile})
    return result, draft.strip()[:900]


def example():
    records = [
        ('Mon', 'laptop', 'Extract volunteer shift times', 320, False),
        ('Tue', 'desktop', 'Compare check-in options', 880, False),
        ('Wed', 'workstation', 'Write an event briefing', 1250, False),
        ('Thu', 'desktop', 'Compare floor plans from notes', 910, False),
        ('Fri', 'laptop', 'Extract accessibility requests', 260, False),
        ('Fri', 'workstation', 'Revise the venue plan after a heat alert', 1370, True),
    ]
    week = [{'day': day, 'device': PROFILES[key].name, 'task': title, 'tokens': tokens, 'rerouted': rerouted}
            for day, key, title, tokens, rerouted in records]
    return {'prompt': PRESET, 'thermal_limit': THERMAL_LIMIT, 'week': week,
            'plan': build_plan(EXAMPLE_TASKS, EXAMPLE_DRAFT, 'Example replay')}
