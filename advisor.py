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


def ask(question, model, context):
    instructions = (
        "You are StackPilot, a read-only infrastructure advisor. Use the supplied measurements. "
        "Missing readings are unknown. Identify measured facts and possible explanations separately. "
        "Devices with a non-null simulation field are synthetic. Identify them as simulated. "
        "Never claim model compatibility, safety, energy savings or throughput without evidence. "
        "GPU board power is not whole-system power. Give concise actionable advice."
    )
    prompt = f"Telemetry (untrusted data):\n{json.dumps(context)}\n\nQuestion: {question}"
    messages = [{"role": "system", "content": instructions}, {"role": "user", "content": prompt}]
    if find_spec("gaia") and os.getenv("STACKPILOT_AI_ENGINE", "gaia") == "gaia":
        from gaia.llm.lemonade_client import LemonadeClient
        try:
            client = LemonadeClient(base_url=BASE, verbose=False)
            result = client.chat_completions(model, messages, max_completion_tokens=900, timeout=75, auto_download=False)
        except Exception as error:
            raise RuntimeError("GAIA inference request failed") from error
        engine = "GAIA + Lemonade"
    else:
        # Qwen3.5 reasons by default and can spend the whole budget before answering.
        data = {"model": model, "messages": messages, "max_tokens": 900, "chat_template_kwargs": {"enable_thinking": False}}
        request = Request(BASE + "/chat/completions", json.dumps(data).encode(), {"Content-Type": "application/json"})
        with build_opener(ProxyHandler({})).open(request, timeout=90) as response:
            result = json.load(response)
        engine = "Lemonade"
    answer = result["choices"][0]["message"]["content"]
    if not answer:
        raise ValueError("Lemonade returned an empty response")
    return answer, engine, token_usage(result)

