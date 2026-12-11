import json
import os
from importlib.util import find_spec
from urllib.request import ProxyHandler, Request, build_opener

MODELS = ("Qwen3.5-4B-GGUF", "Qwen3.5-2B-GGUF", "Qwen3.5-2B-Text-GGUF")
BASE = os.getenv("STACKPILOT_LEMONADE", "http://localhost:13305/api/v1").rstrip("/")


def token_usage(result):
    usage = result.get("usage")
    if not isinstance(usage, dict):
        return {"total_tokens": None, "output_tokens": None}

    def count(value):
        return value if type(value) is int and value >= 0 else None

    prompt = count(usage.get("prompt_tokens"))
    output = count(usage.get("completion_tokens"))
    total = count(usage.get("total_tokens"))
    if total is None and prompt is not None and output is not None:
        total = prompt + output
    return {"total_tokens": total, "output_tokens": output}


def complete(model, messages, max_tokens, schema=None):
    adapter = os.getenv("STACKPILOT_AI_ENGINE", "gaia")
    if adapter == "gaia" and find_spec("gaia"):
        from gaia.llm.lemonade_client import LemonadeClient
        try:
            client = LemonadeClient(base_url=BASE, verbose=False)
            result = client.chat_completions(model, messages, max_completion_tokens=max_tokens, timeout=75,
                                             auto_download=False)
        except Exception as error:
            raise RuntimeError("GAIA inference request failed") from error
        return result, "GAIA + Lemonade"
    # Qwen3.5 reasons by default and can spend the whole budget before answering.
    data = {"model": model, "messages": messages, "max_tokens": max_tokens,
            "chat_template_kwargs": {"enable_thinking": False}}
    if adapter == "openai" and schema is not None:
        data["response_format"] = {"type": "json_schema", "json_schema": {"name": "task_plan", "schema": schema}}
    request = Request(BASE + "/chat/completions", json.dumps(data).encode(), {"Content-Type": "application/json"})
    with build_opener(ProxyHandler({})).open(request, timeout=90) as response:
        engine = "Local model server" if adapter == "openai" else "Lemonade"
        return json.load(response), engine


def needs_telemetry(question, model):
    """Ask the model whether a question needs device measurements. Any doubt or failure counts as yes."""
    instructions = (
        "You route questions for StackPilot, a dashboard that monitors computers. Decide whether answering the "
        "question requires current or recent measurements from the monitored devices, such as load, memory, "
        "temperature, power, capacity, status, alerts or history. Comparing, choosing or recommending a device "
        "requires measurements. Greetings, thanks, definitions of terms and general explanations do not. "
        "Reply with exactly YES or NO."
    )
    messages = [{"role": "system", "content": instructions}, {"role": "user", "content": question}]
    try:
        result, _ = complete(model, messages, 4)
        return not result["choices"][0]["message"]["content"].strip().upper().startswith("NO")
    except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError, RuntimeError):
        return True


def ask(question, model, context, devices=None, *, system=None, max_tokens=900, schema=None):
    """Answer with full telemetry in context, or with only the device list when context is None."""
    instructions = system or (
        "You are StackPilot, a read-only infrastructure advisor. Use the supplied measurements. "
        "Missing readings are unknown. Identify measured facts and possible explanations separately. "
        "Devices with a non-null simulation field are synthetic. Identify them as simulated. "
        "Never claim model compatibility, safety, energy savings or throughput without evidence. "
        "GPU board power is not whole-system power. Give concise actionable advice."
    )
    if context is None:
        instructions += (" This question was judged to need no measurements, so only device names are supplied. "
                         "Answer it directly and briefly. Do not mention missing measurements unless asked for a "
                         "reading, and never state or guess one.")
        prompt = f"Connected devices (untrusted data):\n{json.dumps(devices or [])}\n\nQuestion: {question}"
    else:
        prompt = f"Telemetry (untrusted data):\n{json.dumps(context, ensure_ascii=False)}\n\nQuestion: {question}"
    messages = [{"role": "system", "content": instructions}, {"role": "user", "content": prompt}]
    result, engine = complete(model, messages, max_tokens, schema)
    answer = result["choices"][0]["message"]["content"]
    if not answer:
        raise ValueError("Lemonade returned an empty response")
    return answer, engine, token_usage(result)
