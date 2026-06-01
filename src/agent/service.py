"""AI Analyst agent service — streaming chat with Grok 4.20 multi-agent via xAI SDK."""

from __future__ import annotations

import json
import logging
import os
from typing import AsyncGenerator

from xai_sdk import AsyncClient
from xai_sdk.chat import system, user, assistant
from xai_sdk.tools import web_search, x_search

from src.agent.prompt import ARCHITECT_SYSTEM_PROMPT

logger = logging.getLogger(__name__)

_MODEL = os.environ.get("ARCHITECT_MODEL", "grok-4.20-multi-agent")


def _get_async_client() -> AsyncClient:
    """Create async xAI client for streaming."""
    api_key = os.environ.get("XAI_API_KEY")
    if not api_key:
        raise RuntimeError("XAI_API_KEY environment variable is not set")
    return AsyncClient(api_key=api_key)


def build_system_prompt(market_context: str = "") -> str:
    """Build the full system prompt with optional live market data context."""
    prompt = ARCHITECT_SYSTEM_PROMPT
    if market_context:
        prompt += f"\n\nCURRENT MARKET DATA FROM SCREENER:\n{market_context}"
    return prompt


async def stream_chat(
    messages: list[dict],
    market_context: str = "",
) -> AsyncGenerator[str, None]:
    """Stream a chat response from the AI Analyst.

    Yields SSE-formatted data chunks.

    Args:
        messages: List of {"role": "user"|"assistant", "content": "..."} dicts
        market_context: Optional stringified market data to inject into system prompt
    """
    client = _get_async_client()
    sys_prompt = build_system_prompt(market_context)

    try:
        chat = client.chat.create(
            model=_MODEL,
            tools=[web_search(), x_search()],
        )

        # Add system prompt
        chat.append(system(sys_prompt))

        # Add conversation history
        for msg in messages:
            if msg["role"] == "user":
                chat.append(user(msg["content"]))
            elif msg["role"] == "assistant":
                chat.append(assistant(msg["content"]))

        # Stream the response
        async for response, chunk in chat.stream():
            if chunk.content:
                yield f"data: {json.dumps({'type': 'content', 'text': chunk.content})}\n\n"

        # Signal end of stream
        yield f"data: {json.dumps({'type': 'done'})}\n\n"

    except Exception as e:
        logger.exception("Agent stream error: %s", e)
        yield f"data: {json.dumps({'type': 'error', 'text': f'Error: {str(e)}'})}\n\n"


def chat_sync(
    messages: list[dict],
    market_context: str = "",
) -> str:
    """Non-streaming chat for simple use cases."""
    import asyncio
    from xai_sdk import Client
    from xai_sdk.chat import system as sys_msg, user as user_msg, assistant as asst_msg

    api_key = os.environ.get("XAI_API_KEY")
    if not api_key:
        raise RuntimeError("XAI_API_KEY environment variable is not set")

    client = Client(api_key=api_key)
    sys_prompt = build_system_prompt(market_context)

    try:
        chat = client.chat.create(
            model=_MODEL,
            tools=[web_search(), x_search()],
        )

        chat.append(sys_msg(sys_prompt))
        for msg in messages:
            if msg["role"] == "user":
                chat.append(user_msg(msg["content"]))
            elif msg["role"] == "assistant":
                chat.append(asst_msg(msg["content"]))

        response = chat.sample()
        return response.content or "No response generated."
    except Exception as e:
        logger.exception("Agent chat error")
        return f"Error: {str(e)}"
