import json
import os
from pathlib import Path
from typing import Literal

import httpx
import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

load_dotenv()
ROOT = Path(__file__).resolve().parent
API_BASE = os.getenv("ASTRA_API_BASE", "http://127.0.0.1:8000/v1").rstrip("/")
MODEL = os.getenv("ASTRA_MODEL", "Qwen/Qwen4-35B-A3B")
API_KEY = os.getenv("ASTRA_API_KEY", "")
HOST = os.getenv("ASTRA_HOST", "127.0.0.1")
PORT = int(os.getenv("ASTRA_PORT", "7860"))

app = FastAPI(title="ASTRA", version="1.0.0")
app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")


class Message(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str = Field(min_length=1, max_length=50000)


class ChatRequest(BaseModel):
    messages: list[Message] = Field(min_length=1, max_length=100)
    temperature: float = Field(default=0.7, ge=0, le=2)
    max_tokens: int = Field(default=2048, ge=1, le=8192)


def headers():
    result = {"Content-Type": "application/json"}
    if API_KEY:
        result["Authorization"] = f"Bearer {API_KEY}"
    return result


@app.get("/")
async def index():
    return FileResponse(ROOT / "static" / "index.html")


@app.get("/api/health")
async def health():
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            response = await client.get(f"{API_BASE}/models", headers=headers())
        response.raise_for_status()
        return {"connected": True, "model": MODEL, "api_base": API_BASE}
    except Exception as exc:
        return {"connected": False, "model": MODEL, "api_base": API_BASE, "error": str(exc)}


@app.post("/api/chat")
async def chat(body: ChatRequest):
    payload = {
        "model": MODEL,
        "messages": [m.model_dump() for m in body.messages],
        "temperature": body.temperature,
        "max_tokens": body.max_tokens,
        "stream": True,
    }

    async def generate():
        try:
            timeout = httpx.Timeout(connect=15, read=None, write=30, pool=15)
            async with httpx.AsyncClient(timeout=timeout) as client:
                async with client.stream(
                    "POST", f"{API_BASE}/chat/completions",
                    headers=headers(), json=payload
                ) as response:
                    if response.status_code >= 400:
                        detail = (await response.aread()).decode("utf-8", errors="replace")
                        yield "data: " + json.dumps({"error": f"API {response.status_code}: {detail}"}, ensure_ascii=False) + "\n\n"
                        return
                    async for line in response.aiter_lines():
                        if line.startswith("data:"):
                            data = line[5:].strip()
                            if data == "[DONE]":
                                yield "data: [DONE]\n\n"
                                return
                            try:
                                chunk = json.loads(data)
                                delta = chunk.get("choices", [{}])[0].get("delta", {})
                                content = delta.get("content")
                                if content:
                                    yield "data: " + json.dumps({"content": content}, ensure_ascii=False) + "\n\n"
                            except json.JSONDecodeError:
                                continue
            yield "data: [DONE]\n\n"
        except httpx.RequestError as exc:
            yield "data: " + json.dumps({"error": f"Не удалось подключиться к модели: {exc}"}, ensure_ascii=False) + "\n\n"

    return StreamingResponse(generate(), media_type="text/event-stream", headers={
        "Cache-Control": "no-cache", "X-Accel-Buffering": "no"
    })


if __name__ == "__main__":
    uvicorn.run(app, host=HOST, port=PORT)
