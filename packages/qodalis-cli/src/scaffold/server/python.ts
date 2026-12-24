import { PLUGIN_VERSION, SERVER_PYTHON_VERSION } from './versions';
import { pyString, tomlString } from './escape';
import type { ServerVars } from './vars';

/** The Python package, in `python/` (paths relative to it). */
export function pythonFiles(v: ServerVars): Record<string, string> {
    const m = v.pythonModule;
    return {
        'pyproject.toml': pyproject(v),
        '.gitignore': '__pycache__/\n*.egg-info/\n.venv/\n.pytest_cache/\nbuild/\ndist/\n',
        [`${m}/__init__.py`]: init(v),
        [`${m}/module.py`]: module(v),
        [`${m}/plugin.py`]: pluginEntry(v),
        [`tests/test_${m}.py`]: test(v),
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
keywords = ["qodalis", "cli", "plugin"]
dependencies = [
    "qodalis-cli-server-abstractions>=${SERVER_PYTHON_VERSION}",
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
    return `"""A Qodalis CLI server plugin: the ${v.name} command."""

#: The package's icon on the Qodalis Console's plugins page.
__plugin_icon__ = ${pyString(v.icon)}

from .module import SAMPLE_ITEMS, ${v.pascal}Module, Cli${v.pascal}CommandProcessor

__all__ = ["SAMPLE_ITEMS", "${v.pascal}Module", "Cli${v.pascal}CommandProcessor"]
`;
}

function module(v: ServerVars): string {
    const cls = `Cli${v.pascal}CommandProcessor`;
    return `"""The ${v.name} command and its module."""

from __future__ import annotations

from qodalis_cli_server_abstractions import (
    CliCommandExample,
    CliCommandParameterDescriptor,
    CliCommandProcessor,
    CliModule,
    CliOutput,
    CliProcessCommand,
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    col,
    get_positional_text,
)

#: Sample data of \`${v.name} list\`: replace it with your own.
SAMPLE_ITEMS = [
    {"name": "alpha", "score": 3, "done": True},
    {"name": "beta", "score": 5, "done": False},
    {"name": "gamma", "score": 8, "done": True},
    {"name": "delta", "score": 13, "done": False},
]


class _ListProcessor(CliCommandProcessor):
    """\`${v.name} list\`: a typed table. Rows hold raw values (numbers, booleans); the terminal formats them."""

    @property
    def command(self) -> str:
        return "list"

    @property
    def description(self) -> str:
        return "Lists the sample items as a table"

    @property
    def examples(self) -> list[CliCommandExample]:
        return [CliCommandExample(${pyString(`${v.name} list --limit 2`)}, "The first two items")]

    @property
    def parameters(self) -> list[ICliCommandParameterDescriptor]:
        return [CliCommandParameterDescriptor("limit", "How many items to show", False, "number", None, len(SAMPLE_ITEMS))]

    async def handle_output(self, command: CliProcessCommand, out: CliOutput) -> int:
        try:
            asked = int(float(str(command.args.get("limit", len(SAMPLE_ITEMS)))))
        except ValueError:
            asked = len(SAMPLE_ITEMS)
        limit = asked if asked > 0 else len(SAMPLE_ITEMS)
        out.heading("Items", level=2)
        out.table(SAMPLE_ITEMS[:limit], [col.text("Name"), col.number("Score"), col.bool("Done")])
        return 0


class ${cls}(CliCommandProcessor):
    """\`${v.name}\` greets the value, \`${v.name} list\` shows a table. Output v2: the server downgrades it for older clients."""

    @property
    def command(self) -> str:
        return ${pyString(v.name)}

    @property
    def description(self) -> str:
        return ${pyString(v.description || `The ${v.title} command`)}

    @property
    def module(self) -> str:
        return ${pyString(v.name)}

    @property
    def icon(self) -> str:
        return ${pyString(v.icon)}

    @property
    def value_required(self) -> bool | None:
        return False  # an optional positional value

    @property
    def examples(self) -> list[CliCommandExample]:
        return [
            CliCommandExample(${pyString(`${v.name} Ada`)}, "Greets Ada"),
            CliCommandExample(${pyString(`${v.name} list`)}, "Shows the sample items"),
        ]

    @property
    def documentation(self) -> str:
        return "Give a name as the value to be greeted. The list sub-command shows how a typed table is written."

    @property
    def processors(self) -> list[ICliCommandProcessor]:
        return [_ListProcessor()]

    async def handle_output(self, command: CliProcessCommand, out: CliOutput) -> int:
        who = (get_positional_text(command) or "").strip() or "world"
        out.heading(${pyString(v.title)}, level=2)
        out.text(f"Hello, {who}!")
        return 0


class ${v.pascal}Module(CliModule):
    """The commands of the plugin, registered together (\`builder.add_module(${v.pascal}Module())\`)."""

    @property
    def name(self) -> str:
        return ${pyString(v.name)}

    @property
    def version(self) -> str:
        return ${pyString(PLUGIN_VERSION)}

    @property
    def description(self) -> str:
        return ${pyString(v.description || `The ${v.title} commands`)}

    @property
    def icon(self) -> str | None:
        return ${pyString(v.icon)}

    @property
    def processors(self) -> list[ICliCommandProcessor]:
        return [${cls}()]
`;
}

function pluginEntry(v: ServerVars): string {
    return `"""The entry point a server loads once the package is installed (the \`qodalis_cli.plugins\` entry point of
pyproject.toml). For a server built in code use \`builder.add_module(${v.pascal}Module())\`.
More about what an entry can do (settings, an API, a Console page): https://cli.qodalis.com/docs/server-plugin-commands"""

from __future__ import annotations

from typing import Any

from qodalis_cli_server_abstractions import CliPluginEntryInfo

from .module import ${v.pascal}Module

#: Who the plugin is, for \`builder.add_plugin(...)\`.
plugin = CliPluginEntryInfo(id=${pyString(v.name)}, package=${pyString(v.pythonPackage)}, title=${pyString(v.title)}, icon=${pyString(v.icon)})


async def create_plugin(context: Any) -> Any:
    return ${v.pascal}Module()
`;
}

function test(v: ServerVars): string {
    const cls = `Cli${v.pascal}CommandProcessor`;
    return `import json

from qodalis_cli_server_abstractions import CliCollectingOutput, CliProcessCommand

from ${v.pythonModule} import ${v.pascal}Module, ${cls}
from ${v.pythonModule}.plugin import create_plugin


def _command(value: str = "", **args) -> CliProcessCommand:
    return CliProcessCommand(command=${pyString(v.name)}, raw_command=${pyString(v.name)}, value=value, args=args)


async def _run(processor, command: CliProcessCommand) -> str:
    out = CliCollectingOutput()
    assert await processor.handle_output(command, out) == 0
    return json.dumps(out.blocks)


async def test_greets_the_value():
    assert "Hello, Ada!" in await _run(${cls}(), _command("Ada"))


async def test_greets_the_world_without_a_value():
    assert "Hello, world!" in await _run(${cls}(), _command())


async def test_lists_the_sample_items():
    listing = ${cls}().processors[0]
    text = await _run(listing, _command(limit=2))
    assert "alpha" in text
    assert "gamma" not in text


async def test_entry_returns_the_module():
    module = await create_plugin(None)
    assert isinstance(module, ${v.pascal}Module)
    assert [p.command for p in module.processors] == [${pyString(v.name)}]
`;
}
