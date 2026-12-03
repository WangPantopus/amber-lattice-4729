"""Guarded GET for addresses that come from data (feed rows, Google News, redirects), the seeder's side of
backend/services/aroundYou/guardedFetch.js.

- http or https only, no user name or password in the address, at most 2048 characters;
- public addresses only. Each request resolves the name once and every address DNS gives must be public; the
  connection then goes to one of those checked addresses, so no second lookup can swap them. TLS still checks the
  certificate against the name, and the Host header carries the name. An address literal is checked as it is.
  Private, loopback, link-local (cloud metadata), carrier-grade NAT, multicast, reserved, unique-local and the
  IPv6 transition ranges are refused;
- at most ``max_redirects`` redirects, each checked again from the start and against the caller's rule;
- at most ``max_bytes`` of body, counted as it arrives;
- one deadline for the whole fetch (DNS, redirects, headers and body).
"""

from __future__ import annotations

import asyncio
import ipaddress
import socket
from collections.abc import Callable

import httpx

MAX_URL_LENGTH = 2048
_SCHEMES = frozenset({"http", "https"})
# The copy handed back holds the decoded body, so it drops these.
_BODY_HEADERS = frozenset({"content-encoding", "content-length", "transfer-encoding"})
# IPv6 ranges that carry or translate an IPv4 address, or are deprecated: never a feed's own server.
_REFUSED_V6 = tuple(
    ipaddress.ip_network(net)
    for net in ("::/96", "64:ff9b::/96", "64:ff9b:1::/48", "2001::/32", "2002::/16", "fec0::/10")
)


class FetchRefused(Exception):
    """An address or answer the guard won't read; ``reason`` is a short code for logs."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def public_address(value: object) -> bool:
    """True only for a global unicast address."""
    try:
        address = ipaddress.ip_address(str(value).strip("[]"))
    except ValueError:
        return False
    if address.version == 6:
        if address.ipv4_mapped is not None:
            address = address.ipv4_mapped
        elif any(address in net for net in _REFUSED_V6):
            return False
    return address.is_global and not (
        address.is_private
        or address.is_loopback
        or address.is_link_local
        or address.is_multicast
        or address.is_reserved
        or address.is_unspecified
    )


def _is_ip(host: str) -> bool:
    try:
        ipaddress.ip_address(host)
    except ValueError:
        return False
    return True


def checked_url(value: str | httpx.URL) -> httpx.URL:
    """The address as one this guard will fetch, or FetchRefused saying why not."""
    text = str(value or "").strip()
    if not text or len(text) > MAX_URL_LENGTH:
        raise FetchRefused("bad_address")
    try:
        url = httpx.URL(text)
        host = url.raw_host.decode("ascii").lower()
    except (httpx.InvalidURL, UnicodeError, ValueError):
        raise FetchRefused("bad_address") from None
    if url.scheme not in _SCHEMES:
        raise FetchRefused("not_http")
    if url.userinfo or not host:
        raise FetchRefused("bad_address")
    if _is_ip(host):
        if not public_address(host):
            raise FetchRefused("private_address")
    elif "." not in host:
        raise FetchRefused("private_address")
    return url.copy_with(fragment=None)


def web_link(value: object) -> str | None:
    """A link from a feed, kept only when it is an http(s) address with a host."""
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text or len(text) > MAX_URL_LENGTH:
        return None
    try:
        url = httpx.URL(text)
    except (httpx.InvalidURL, ValueError):
        return None
    return text if url.scheme in _SCHEMES and url.host else None


async def _public_addresses(host: str, port: int) -> list[str]:
    """Every address the name resolves to, IPv4 first; FetchRefused unless all are public."""
    if _is_ip(host):
        return [host]
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError) as exc:
        raise httpx.ConnectError(f"{host} did not resolve") from exc
    addresses = list(dict.fromkeys(str(info[4][0]) for info in infos))
    if not addresses or not all(public_address(address) for address in addresses):
        raise FetchRefused("private_address")
    return sorted(addresses, key=lambda address: ":" in address)


async def _get_once(
    url: httpx.URL, headers: dict[str, str], timeout: float, max_bytes: int,
) -> tuple[httpx.Response, bytes]:
    """One GET of a checked URL, no redirect followed, connected only to checked addresses."""
    host = url.raw_host.decode("ascii")
    addresses = await _public_addresses(host, url.port or (443 if url.scheme == "https" else 80))
    request_headers = {**headers, "Host": url.netloc.decode("ascii")}
    extensions = {"sni_hostname": host} if url.scheme == "https" else {}
    # A fresh client per address: a pooled connection never carries one name's TLS session to another. An
    # address that can't be reached (no IPv6 route, say) gives way to the next, as a plain connect would.
    for index, address in enumerate(addresses):
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                async with client.stream(
                    "GET", url.copy_with(host=address), headers=request_headers, extensions=extensions,
                ) as response:
                    body = bytearray()
                    if response.is_success:
                        async for chunk in response.aiter_bytes():
                            body += chunk
                            if len(body) > max_bytes:
                                raise FetchRefused("too_large")
                    return response, bytes(body)
        except (httpx.ConnectError, httpx.ConnectTimeout):
            if index == len(addresses) - 1:
                raise
    raise httpx.ConnectError(f"{host} did not resolve")


async def guarded_get(
    url: str,
    *,
    headers: dict[str, str],
    timeout: float,
    max_bytes: int,
    max_redirects: int,
    may_redirect: Callable[[httpx.URL, httpx.URL], bool],
) -> httpx.Response:
    """GET ``url`` under the guard. A non-2xx answer comes back with its status and an empty body."""
    first = target = checked_url(url)
    for _ in range(max_redirects + 1):
        response, body = await _get_once(target, headers, timeout, max_bytes)
        if response.is_redirect:
            try:
                target = checked_url(target.join(response.headers["location"]))
            except FetchRefused as exc:
                raise FetchRefused("redirect_off_site" if exc.reason == "not_http" else exc.reason) from None
            if not may_redirect(first, target):
                raise FetchRefused("redirect_off_site")
            continue
        kept = [(k, v) for k, v in response.headers.multi_items() if k.lower() not in _BODY_HEADERS]
        return httpx.Response(
            response.status_code, headers=kept, content=body, request=httpx.Request("GET", target),
        )
    raise FetchRefused("too_many_redirects")


def fetch(
    url: str,
    *,
    headers: dict[str, str],
    timeout: float,
    max_bytes: int,
    max_redirects: int,
    may_redirect: Callable[[httpx.URL, httpx.URL], bool],
) -> httpx.Response:
    """guarded_get with one deadline for the whole fetch."""
    return asyncio.run(asyncio.wait_for(
        guarded_get(
            url, headers=headers, timeout=timeout, max_bytes=max_bytes,
            max_redirects=max_redirects, may_redirect=may_redirect,
        ),
        timeout,
    ))
