import { PLUGIN_VERSION, SERVER_PYTHON_VERSION } from '../versions';
import { pyString, tomlString } from '../escape';
import type { ServerVars } from '../vars';
import { CONNECTION_KEY, CONNECTION_LABEL, CONNECTION_TEXT, PREFIX_DEFAULT, PREFIX_KEY, PREFIX_LABEL, PREFIX_TEXT, STORE_ORDER, connectionEnv } from './shared';
import { cacheStorePythonReadme } from './docs';

/** The Python package of the `cache-store` template, in `python/` (paths relative to it). */
export function cacheStorePythonFiles(v: ServerVars, prog: string): Record<string, string> {
    const m = v.pythonModule;
    return {
        'pyproject.toml': pyproject(v),
        '.gitignore': '__pycache__/\n*.egg-info/\n.venv/\n.pytest_cache/\nbuild/\ndist/\n',
        [`${m}/__init__.py`]: init(v),
        [`${m}/store.py`]: store(v),
        [`${m}/plugin.py`]: pluginEntry(v),
        [`tests/test_${m}.py`]: test(v),
        'README.md': cacheStorePythonReadme(v, prog),
    };
}

function pyproject(v: ServerVars): string {
    const m = v.pythonModule;
    return `[build-system]
requires = ["hatchling"]
build-backend = "hatchling.build"

[project]
name = ${tomlString(v.pythonPackage)}
version = ${tomlString(PLUGIN_VERSION)}
description = ${tomlString(v.description)}
readme = "README.md"
requires-python = ">=3.10"
keywords = ["qodalis", "cli", "plugin", "cache"]
dependencies = [
    "qodalis-cli-server-abstractions>=${SERVER_PYTHON_VERSION}",
    "fastapi>=0.100",
]

[project.optional-dependencies]
test = [
    "pytest>=7.0",
    "pytest-asyncio>=0.21",
]

# How a server finds the plugin once the package is installed: the module's create_plugin
[project.entry-points."qodalis_cli.plugins"]
${v.name} = ${tomlString(`${m}.plugin:create_plugin`)}

[tool.hatch.build.targets.wheel]
packages = [${tomlString(m)}]

[tool.hatch.build.targets.sdist]
include = [${tomlString(`${m}/**`)}, "README.md"]

[tool.pytest.ini_options]
asyncio_mode = "auto"
asyncio_default_fixture_loop_scope = "function"
testpaths = ["tests"]
`;
}

function init(v: ServerVars): string {
    return `"""A Qodalis CLI server plugin: the ${v.name} cache store."""

#: The package's icon on the Qodalis Console's plugins page.
__plugin_icon__ = ${pyString(v.icon)}

from .store import ${v.pascal}Store

__all__ = ["${v.pascal}Store"]
`;
}

function store(v: ServerVars): string {
    const cls = `${v.pascal}Store`;
    return `"""The ${v.name} cache store: the contract \`ICliCacheStore\` of the server's cache."""

from __future__ import annotations

import dataclasses
import time
from datetime import datetime, timezone
from typing import Any, Callable, Optional

from qodalis_cli_server_abstractions.cache import CliCacheKeyInfo, CliCacheStored, CliCacheStoreStats, cache_namespace_of


class ${cls}:
    """The server's cache store: the core's cache does JSON, namespaces, single flight, stale-while-revalidate and counters; a store only keeps
    entries.  This one keeps them in a dict so that the plugin installs, runs and passes its tests as generated.  Every place where you talk to your
    backend is marked \`\`BACKEND:\`\`; the rest is the contract, which a real backend must keep too."""

    #: What the Cache page and \`\`GET /cache/stats\`\` call the store.  The server words it itself only for \`\`memory\`\`, \`\`redis\`\`, \`\`hybrid\`\` and
    #: \`\`distributed\`\`; any other name is shown as it is.  (\`\`QCLI_CACHE_BACKEND=redis|hybrid\`\` makes the server fail the start unless the store has
    #: that name, so leave the variable unset for a store of your own; \`\`memory\`\` makes the server ignore the plugin.)
    name = ${pyString(v.name)}

    #: SHARED: do other copies of the server see the same entries?  Keep \`\`False\`\` while the entries live in this process.  Set \`\`True\`\` only when the
    #: backend is shared by every copy (Redis, a database): then the server announces nothing between copies (no \`\`cache:invalidated\`\` event is needed,
    #: your backend is the one truth) and uses \`\`lock\`\` (below) for the single flight of \`\`get_or_create\`\` across copies.  While it is \`\`False\`\` and
    #: the event transport is shared (database, RabbitMQ), the server announces every delete with the event \`\`cache:invalidated\`\` so the other copies
    #: drop theirs.
    shared = False

    #: \`\`keys()\`\` and the sizes work.  Set \`\`False\`\` for a backend that cannot list its keys (the Console then says so).
    lists = True

    def __init__(
        self,
        *,
        connection_string: str = "",
        key_prefix: str = "",
        max_entries: int = 10_000,
        now: Optional[Callable[[], float]] = None,
    ) -> None:
        """\`\`connection_string\`\`: how to reach your backend (the setting \`\`${CONNECTION_KEY}\`\`; empty: the entries stay in this process).
        \`\`key_prefix\`\`: prepended to every key in the backend (the setting \`\`${PREFIX_KEY}\`\`), so deployments sharing one backend never see each
        other's entries.  \`\`max_entries\`\`: the in-memory sample only (the oldest write goes first), your backend has its own limits.  \`\`now\`\`: the clock
        in epoch milliseconds (tests move it)."""
        self._connection_string = connection_string
        self._prefix = key_prefix
        self._now = now or (lambda: time.time() * 1000)
        #: The bounds of a memory store, shown by the stats: \`\`(max_entries, max_bytes)\`\`.  Drop it when the backend bounds itself.
        self.limits = (max_entries, 67_108_864)
        #: Set by the cache: call it with the key of every entry the store removed to make room (not for a delete or an expiry).
        self.eviction_listener: Optional[Callable[[str], None]] = None
        self._started = False
        # BACKEND: replace this dict with your client (a connection, a pool, a collection...); the methods below say what each call needs.
        self._items: "dict[str, tuple[CliCacheStored, int]]" = {}

    def describe(self) -> str:
        """What the health entry \`\`cache\`\` shows as the store in use.  Never the connection string."""
        return ${pyString(`${v.name} (in memory)`)}

    async def start(self, host: Any = None) -> None:
        """Called once when the server starts.  Connect here (or lazily on the first command); \`\`ping\`\` is what proves the backend answers."""
        # BACKEND: open the connection with self._connection_string.
        self._started = True

    async def stop(self) -> None:
        """Called when the server stops: close what \`\`start\`\` opened."""
        # BACKEND: close the connection.
        self._started = False

    async def ping(self) -> None:
        """The server calls it once after \`\`start\`\`: the health entry \`\`cache\`\` is \`\`ok\`\` only when it returns and \`\`failing\`\` (with the message) when
        it raises, and the cache then behaves as empty.  Raise whatever your client raises when the backend does not answer."""
        if not self._started:
            raise RuntimeError("the store has not started")
        # BACKEND: await client.ping(), or any cheap command.

    # BACKEND: the entry is what you store, as JSON text if you like (\`\`value\`\` is already JSON text).  The entry lives until \`\`stale_until\`\`;
    # \`\`expires_at\`\` is when it stops being fresh, and between the two only \`\`get_or_create\`\` may answer it, so the store keeps it (a TTL of
    # \`\`stale_until - now\`\` in your backend).
    async def get(self, key: str) -> Optional[CliCacheStored]:
        full = self._prefix + key
        item = self._items.get(full)
        if item is None:
            return None
        if self._now() >= item[0].stale_until:
            del self._items[full]
            return None
        return dataclasses.replace(item[0], tags=list(item[0].tags))

    async def set(self, key: str, entry: CliCacheStored) -> None:
        full = self._prefix + key
        size = len(entry.value.encode("utf-8"))
        if size > self.limits[1]:
            return
        # BACKEND: write the entry with its tags (a set of keys per tag is the usual index), replacing the old entry and the old tags of the key.
        self._items.pop(full, None)
        self._items[full] = (dataclasses.replace(entry, tags=list(entry.tags)), size)
        while len(self._items) > self.limits[0]:
            oldest = next(iter(self._items))
            if oldest == full:
                break
            del self._items[oldest]
            if self.eviction_listener:
                self.eviction_listener(oldest[len(self._prefix):])

    async def delete(self, key: str) -> bool:
        """True when the key was there."""
        # BACKEND: delete the key (and remove it from its tags).
        return self._items.pop(self._prefix + key, None) is not None

    async def delete_by_tag(self, tag: str, quiet: bool = False) -> int:
        """Deletes every entry carrying the tag; answers how many.  \`\`quiet\`\`: the delete answers an event every copy already received, so a store
        that announces its own deletes (a hybrid) must not announce this one."""
        # BACKEND: a backend keeps an index (a set of keys per tag) instead of reading every entry, which is what this loop does.
        doomed = [full for full, (stored, _) in self._items.items() if tag in stored.tags]
        for full in doomed:
            del self._items[full]
        return len(doomed)

    async def delete_by_prefix(self, prefix: str, quiet: bool = False) -> int:
        """Deletes every entry whose key starts with the prefix; the empty prefix deletes everything of this store.  Answers how many."""
        # BACKEND: scan with the key pattern \`\`<key_prefix><prefix>*\`\` (escape the glob characters of the prefix) and delete in batches.
        doomed = [full for full in self._items if full.startswith(self._prefix + prefix)]
        for full in doomed:
            del self._items[full]
        return len(doomed)

    async def keys(self, prefix: str, q: str, page: int, size: int) -> tuple:
        """\`\`(items, total)\`\`: the keys that start with \`\`prefix\`\` and contain \`\`q\`\` (any case), sorted, one page (\`\`page\`\` counts from 1).  For
        people: the Cache page."""
        now = self._now()
        needle = q.lower()
        # BACKEND: scan the keys of this store; answer only the page asked for.
        matching = sorted(
            (full[len(self._prefix):], stored, size_bytes)
            for full, (stored, size_bytes) in self._items.items()
            if full[len(self._prefix):].startswith(prefix) and now < stored.stale_until and (not needle or needle in full[len(self._prefix):].lower())
        )
        start = max(0, (page - 1) * size)
        items = [CliCacheKeyInfo(key=key, bytes=size_bytes, expires_at=_iso(stored.expires_at), tags=list(stored.tags)) for key, stored, size_bytes in matching[start:start + size]]
        return items, len(matching)

    async def stats(self) -> CliCacheStoreStats:
        """Entries and bytes of the store, and per namespace (the text of a key before its first \`\`:\`\`, \`\`default\`\` without one)."""
        now = self._now()
        by_namespace: dict[str, list] = {}
        entries = 0
        total = 0
        # BACKEND: a backend that cannot count cheaply may sample or keep counters; \`\`lists = False\`\` answers zeros.
        for full, (stored, size_bytes) in self._items.items():
            if now >= stored.stale_until:
                continue
            row = by_namespace.setdefault(cache_namespace_of(full[len(self._prefix):]), [0, 0])
            row[0] += 1
            row[1] += size_bytes
            entries += 1
            total += size_bytes
        return CliCacheStoreStats(entries=entries, bytes=total, namespaces=[{"name": n, "entries": r[0], "bytes": r[1]} for n, r in sorted(by_namespace.items())])

    # A shared store also implements \`\`lock\`\`, the cross-copy lock of \`\`get_or_create\`\` (return the async release function, or None when someone else
    # holds it).  In Redis it is \`\`SET <key> <token> NX PX <ms>\`\`, released by a compare-and-delete so a late release never frees another holder:
    #
    # async def lock(self, key: str, ms: float) -> Optional[Callable[[], Any]]: ...


def _iso(ms: float) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
`;
}

function pluginEntry(v: ServerVars): string {
    const cls = `${v.pascal}Store`;
    return `"""The entry point a server loads once the package is installed (the \`\`qodalis_cli.plugins\`\` entry point of pyproject.toml, or
\`\`builder.add_plugin(entry, options)\`\`): it hands the server a cache store.  The server takes the store from the result's \`\`cache_store\`\`; two plugins
providing one fail the mount, naming both.  \`\`QCLI_CACHE_BACKEND=memory\`\` makes the server ignore the store.  The health entry \`\`cache\`\` is
registered by the server and is \`\`ok\`\` once \`\`ping\`\` of the store answered.
More about what an entry can do (settings, an API, a Console page): https://cli.qodalis.com/docs/server-plugin-commands"""

from __future__ import annotations

import os
from typing import Any

from fastapi import APIRouter
from qodalis_cli_server_abstractions import CliPluginEntryInfo
from qodalis_cli_server_abstractions.config import CliConfigSettingDefinition, CliConfigValidation

from .store import ${cls}

#: Who the plugin is, for \`\`builder.add_plugin(...)\`\`.
plugin = CliPluginEntryInfo(id=${pyString(v.name)}, package=${pyString(v.pythonPackage)}, title=${pyString(v.title)}, icon=${pyString(v.icon)})

#: Where the plugin loads among the others: the cache before the plugins that use it (cache-redis is 40 too; the default is 50).
order = ${STORE_ORDER}

DEFAULT_KEY_PREFIX = ${pyString(PREFIX_DEFAULT)}


def settings() -> list[CliConfigSettingDefinition]:
    """The settings the Console edits (\`\`config set ${v.name}.settings.<key>\`\`)."""
    return [
        CliConfigSettingDefinition(key=${pyString(CONNECTION_KEY)}, label=${pyString(CONNECTION_LABEL)}, type="secret", requires_restart=True,
                                   description=${pyString(`${CONNECTION_TEXT}. Default: the environment variable ${connectionEnv(v)}`)}),
        CliConfigSettingDefinition(key=${pyString(PREFIX_KEY)}, label=${pyString(PREFIX_LABEL)}, type="string", default=DEFAULT_KEY_PREFIX, validation=CliConfigValidation(max=200),
                                   requires_restart=True, description=${pyString(PREFIX_TEXT)}),
    ]


def cache_key_prefix(setting: str, deployment_id: str = "") -> str:
    """The key prefix: the setting when given, else \`\`qcli:cache:<id>:\`\` (the deployment id is \`\`default\`\` when the host sets none)."""
    if setting and setting != DEFAULT_KEY_PREFIX:
        return setting
    return f"{DEFAULT_KEY_PREFIX}{deployment_id or 'default'}:"


class _StorePlugin:
    """A plugin result without routes: the server takes the store from it (\`\`cache_store\`\`).  The router stays empty, but the server
    mounts only a result that has one."""

    prefix = ${pyString(`/${v.name}`)}
    cli_routes = False
    events: list = []

    def __init__(self, store: Any) -> None:
        self.router = APIRouter()
        self.cache_store = store


async def create_plugin(context: Any) -> Any:
    provider = await context.settings(title=${pyString(v.title)}, description=${pyString(`The ${v.title} cache store of the server`)}, settings=settings())

    def text(key: str) -> str:
        return str(provider.value("settings", key) or "").strip()

    connection_string = text(${pyString(CONNECTION_KEY)}) or os.environ.get(${pyString(connectionEnv(v))}, "").strip()
    # BACKEND: when the plugin cannot work without a connection string, mark \`\`required=True\`\` on that setting and stop here:
    #   if not connection_string:
    #       return context.needs_configuration([${pyString(CONNECTION_KEY)}])
    # The server then keeps its memory cache and the plugin waits for the setting.
    store = ${cls}(connection_string=connection_string, key_prefix=cache_key_prefix(text(${pyString(PREFIX_KEY)}), getattr(context, "deployment_id", "") or ""))
    return _StorePlugin(store)
`;
}

function test(v: ServerVars): string {
    const cls = `${v.pascal}Store`;
    const m = v.pythonModule;
    return `"""What the server's cache needs from any store, written against the contract (\`\`ICliCacheStore\`\`): when you replace the in-memory sample with
your backend, these tests must still pass (point \`\`make()\`\` at a test instance of it; keep the clock injectable or use short real sleeps)."""

import json
from types import SimpleNamespace

import pytest
from qodalis_cli_server_abstractions.cache import CliCacheStored

from ${m} import ${cls}
from ${m}.plugin import cache_key_prefix, create_plugin

CLOCK = {"now": 1_000_000.0}


def make(**options) -> ${cls}:
    return ${cls}(now=lambda: CLOCK["now"], **options)


def entry(value, **over) -> CliCacheStored:
    now = CLOCK["now"]
    fields = dict(value=json.dumps(value), written_at=now, expires_at=now + 60_000, stale_until=now + 60_000, tags=[])
    fields.update(over)
    return CliCacheStored(**fields)


def test_names_itself_and_says_whether_copies_share_it_and_whether_it_lists():
    store = make()
    assert store.name == ${pyString(v.name)}
    assert store.shared is False
    assert store.lists is True
    assert store.describe()


def test_describe_never_carries_the_connection_string():
    assert "hunter2" not in make(connection_string="secret://user:hunter2@host").describe()


async def test_ping_returns_once_the_store_started_and_raises_before():
    store = make()
    with pytest.raises(RuntimeError):
        await store.ping()
    await store.start(SimpleNamespace(instance_id="a", bus=None))
    await store.ping()
    await store.stop()
    with pytest.raises(RuntimeError):
        await store.ping()


async def test_returns_what_was_stored_and_none_for_a_key_that_is_not_there():
    store = make()
    stored = entry({"n": 1}, tags=["t"], sliding_ms=5000, max_expires_at=CLOCK["now"] + 90_000)
    await store.set("a:1", stored)
    assert await store.get("a:1") == stored
    assert await store.get("a:2") is None


async def test_a_write_replaces_the_entry_and_its_tags():
    store = make()
    await store.set("k", entry(1, tags=["old"]))
    await store.set("k", entry(2, tags=["new"]))
    assert await store.delete_by_tag("old") == 0
    assert (await store.get("k")).value == "2"
    assert await store.delete_by_tag("new") == 1


async def test_keeps_an_entry_until_stale_until_and_drops_it_after():
    store = make()
    await store.set("k", entry("v", expires_at=CLOCK["now"] + 10_000, stale_until=CLOCK["now"] + 40_000))
    CLOCK["now"] += 20_000
    assert await store.get("k") is not None  # stale, not gone: only get_or_create may answer it
    CLOCK["now"] += 25_000
    assert await store.get("k") is None


async def test_delete_answers_whether_the_key_was_there():
    store = make()
    await store.set("k", entry(1))
    assert await store.delete("k") is True
    assert await store.delete("k") is False
    assert await store.get("k") is None


async def test_delete_by_tag_removes_the_entries_with_the_tag_and_counts_them():
    store = make()
    await store.set("a:1", entry(1, tags=["x", "y"]))
    await store.set("a:2", entry(2, tags=["x"]))
    await store.set("b:1", entry(3, tags=["y"]))
    assert await store.delete_by_tag("x") == 2
    assert await store.get("a:1") is None
    assert await store.get("b:1") is not None
    assert await store.delete_by_tag("x") == 0


async def test_delete_by_prefix_removes_the_keys_under_the_prefix_and_the_empty_prefix_removes_everything():
    store = make()
    await store.set("a:1", entry(1))
    await store.set("a:2", entry(2))
    await store.set("b:1", entry(3))
    assert await store.delete_by_prefix("a:") == 2
    assert await store.get("b:1") is not None
    assert await store.delete_by_prefix("") == 1
    assert (await store.stats()).entries == 0


async def test_keys_are_sorted_filtered_by_prefix_and_q_paged_from_1_with_the_total_and_expired_ones_are_not_listed():
    store = make()
    for key in ["a:3", "a:1", "a:2", "b:1", "a:Zed"]:
        await store.set(key, entry(key, tags=["t"]))
    await store.set("a:old", entry(0, expires_at=CLOCK["now"] + 1, stale_until=CLOCK["now"] + 1))
    CLOCK["now"] += 10
    items, total = await store.keys("", "", 1, 100)
    assert total == 5
    assert [i.key for i in items] == ["a:1", "a:2", "a:3", "a:Zed", "b:1"]
    assert items[0].bytes == len(json.dumps("a:1")) and items[0].tags == ["t"]
    assert items[0].expires_at.endswith("Z")
    page, total = await store.keys("a:", "", 2, 2)
    assert total == 4
    assert [i.key for i in page] == ["a:3", "a:Zed"]
    found, _ = await store.keys("", "ZED", 1, 10)
    assert [i.key for i in found] == ["a:Zed"]


async def test_stats_count_entries_and_bytes_per_namespace_the_text_before_the_first_colon_and_default_without_one():
    store = make()
    await store.set("a:1", entry("xx"))
    await store.set("a:2", entry("yyy"))
    await store.set("plain", entry("é"))
    stats = await store.stats()

    def size(value):
        return len(json.dumps(value).encode("utf-8"))

    assert stats.entries == 3
    assert stats.bytes == size("xx") + size("yyy") + size("é")
    assert stats.namespaces == [
        {"name": "a", "entries": 2, "bytes": size("xx") + size("yyy")},
        {"name": "default", "entries": 1, "bytes": size("é")},
    ]


async def test_the_key_prefix_stays_inside_the_store_keys_come_back_without_it():
    store = make(key_prefix="qcli:cache:prod:")
    await store.set("a:1", entry(1))
    items, _ = await store.keys("", "", 1, 10)
    assert [i.key for i in items] == ["a:1"]
    assert await store.delete("a:1") is True


async def test_removes_the_oldest_write_when_over_max_entries_and_tells_the_eviction_listener():
    store = make(max_entries=2)
    evicted: list[str] = []
    store.eviction_listener = evicted.append
    await store.set("a", entry(1))
    await store.set("b", entry(2))
    await store.set("c", entry(3))
    assert evicted == ["a"]
    assert await store.get("a") is None
    assert await store.get("c") is not None


def _context(**over):
    provider = SimpleNamespace(value=lambda section, key: None, missing_required=lambda: [])

    async def settings(**_kwargs):
        return provider

    values = dict(deployment_id="", options={}, settings=settings, needs_configuration=lambda missing: None)
    values.update(over)
    return SimpleNamespace(**values)


async def test_the_plugin_hands_the_server_the_store_through_cache_store():
    result = await create_plugin(_context())
    assert isinstance(result.cache_store, ${cls})
    assert result.prefix == ${pyString(`/${v.name}`)}


def test_the_key_prefix_defaults_to_the_deployment_id():
    assert cache_key_prefix("", "") == "qcli:cache:default:"
    assert cache_key_prefix("", "staging") == "qcli:cache:staging:"
    assert cache_key_prefix("mine:", "staging") == "mine:"
`;
}
