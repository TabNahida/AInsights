"""HTTP fetching helpers for official model cards and benchmark sources."""

from __future__ import annotations

import json
from typing import Any, Callable
from urllib.request import Request, urlopen
from uuid import uuid4


def fetch_html(
    url: str,
    timeout: float = 30,
    headers: dict[str, str] | None = None,
) -> str:
    request_headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/125.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
    }
    request_headers.update(headers or {})
    request = Request(url, headers=request_headers)
    with urlopen(request, timeout=timeout) as response:
        return response.read().decode("utf-8", errors="replace")


def fetch_official_source_text(
    spec: dict[str, Any],
    timeout: float = 30,
    *,
    fetcher: Callable[..., str] = fetch_html,
) -> str:
    """Fetch one source and unwrap provider JSON when its stable API returns article text."""

    headers = dict(spec.get("requestHeaders") or {})
    request_id_header = spec.get("requestIdHeader")
    if request_id_header:
        headers[str(request_id_header)] = str(uuid4())
    text = fetcher(
        str(spec.get("rawUrl") or spec["url"]),
        timeout=timeout,
        headers=headers or None,
    )

    articles_path = spec.get("jsonArticlesPath")
    content_path = spec.get("jsonContentPath")
    if not articles_path and not content_path:
        return text
    payload: Any = json.loads(text)
    if articles_path:
        articles: Any = payload
        for key in articles_path:
            if not isinstance(articles, dict) or key not in articles:
                raise ValueError(
                    f"source {spec.get('id')!r} JSON response is missing "
                    f"{'.'.join(articles_path)}"
                )
            articles = articles[key]
        selector = dict(spec.get("jsonArticleSelector") or {})
        if not isinstance(articles, list) or not selector:
            raise ValueError(
                f"source {spec.get('id')!r} JSON article collection is invalid"
            )
        article = next(
            (
                item
                for item in articles
                if isinstance(item, dict)
                and all(item.get(key) == value for key, value in selector.items())
            ),
            None,
        )
        content_key = str(spec.get("jsonArticleContentKey") or "content")
        article_text = article.get(content_key) if isinstance(article, dict) else None
        if not isinstance(article_text, str) or not article_text.strip():
            raise ValueError(
                f"source {spec.get('id')!r} JSON response has no matching article text"
            )
        return article_text

    for key in content_path:
        if not isinstance(payload, dict) or key not in payload:
            raise ValueError(
                f"source {spec.get('id')!r} JSON response is missing {'.'.join(content_path)}"
            )
        payload = payload[key]
    if not isinstance(payload, str) or not payload.strip():
        raise ValueError(
            f"source {spec.get('id')!r} JSON field {'.'.join(content_path)} is not article text"
        )
    return payload
