import { PLUGIN_VERSION, SERVER_NUGET_VERSION, TEST_SDK_VERSION, XUNIT_VERSION } from './versions';
import { csString, xmlText } from './escape';
import type { ServerVars } from './vars';

/** The .NET package, in `dotnet/` (paths relative to it). The tests are a project of their own in `tests/`. */
export function dotnetFiles(v: ServerVars): Record<string, string> {
    return {
        [`${v.dotnetPackage}.csproj`]: csproj(v),
        '.gitignore': 'bin/\nobj/\nnupkg/\n*.user\n',
        [`${v.pascal}PluginEntry.cs`]: pluginEntry(v),
        [`${v.pascal}Module.cs`]: module(v),
        [`Cli${v.pascal}CommandProcessor.cs`]: processor(v),
        [`tests/${v.dotnetPackage}.Tests.csproj`]: testCsproj(v),
        [`tests/${v.pascal}Tests.cs`]: test(v),
    };
}

function csproj(v: ServerVars): string {
    return `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
    <RootNamespace>${v.dotnetNamespace}</RootNamespace>
    <PackageId>${xmlText(v.dotnetPackage)}</PackageId>
    <Version>${PLUGIN_VERSION}</Version>
    <Description>${xmlText(v.description || v.title)}</Description>
    <PackageTags>qodalis;cli;plugin</PackageTags>
    <PackageReadmeFile>README.md</PackageReadmeFile>
    <!-- A stable version may depend on the servers' prerelease while they are in beta -->
    <NoWarn>$(NoWarn);NU5104</NoWarn>
  </PropertyGroup>
  <ItemGroup>
    <!-- The tests are a project of their own -->
    <Compile Remove="tests/**" />
    <None Include="README.md" Pack="true" PackagePath="\\" />
  </ItemGroup>
  <ItemGroup>
    <PackageReference Include="Qodalis.Server" Version="${SERVER_NUGET_VERSION}" />
  </ItemGroup>
  <ItemGroup>
    <!-- The package's icon on the Console's plugins page -->
    <AssemblyMetadata Include="QodalisCliIcon" Value="${xmlText(v.icon)}" />
  </ItemGroup>
</Project>
`;
}

function processor(v: ServerVars): string {
    const cls = `Cli${v.pascal}CommandProcessor`;
    return `using Qodalis.Server;
using Qodalis.Server.Abstractions;
using Qodalis.Server.Abstractions.Helpers;

namespace ${v.dotnetNamespace};

/// <summary>Sample data of the list sub-command: replace it with your own.</summary>
public static class SampleItems
{
    public static readonly IReadOnlyList<(string Name, int Score, bool Done)> All =
    [
        ("alpha", 3, true),
        ("beta", 5, false),
        ("gamma", 8, true),
        ("delta", 13, false),
    ];
}

/// <summary>The list sub-command: a typed table. Rows hold raw values (numbers, booleans); the terminal formats them.</summary>
public class ${v.pascal}ListProcessor : CliCommandProcessor, ICliOutputCommandProcessor
{
    public override string Command { get; set; } = "list";
    public override string Description { get; set; } = "Lists the sample items as a table";

    public override IEnumerable<CliCommandExample>? Examples { get; set; } =
    [
        new(${csString(`${v.name} list --limit 2`)}, "The first two items"),
    ];

    public override IEnumerable<ICliCommandParameterDescriptor>? Parameters { get; set; } =
    [
        new CliCommandParameterDescriptor
        {
            Name = "limit",
            Description = "How many items to show",
            Type = CommandParameterType.Number,
            DefaultValue = SampleItems.All.Count,
        },
    ];

    public Task<int> HandleOutputAsync(CliProcessCommand command, ICliOutput output, CancellationToken cancellationToken)
    {
        var limit = command.Args.TryGetValue("limit", out var raw) && int.TryParse(raw?.ToString(), out var n) && n > 0 ? n : SampleItems.All.Count;
        var rows = SampleItems.All.Take(limit).Select(item => new object?[] { item.Name, item.Score, item.Done }).ToList();
        output.Heading("Items", level: 2);
        output.Table(rows, [Col.Text("Name"), Col.Number("Score"), Col.Bool("Done")]);
        return Task.FromResult(0);
    }
}

/// <summary>The command: greets the value; its list sub-command shows a table. Output v2: the server downgrades it for older clients.</summary>
public class ${cls} : CliCommandProcessor, ICliOutputCommandProcessor
{
    public override string Command { get; set; } = ${csString(v.name)};
    public override string Description { get; set; } = ${csString(v.description || `The ${v.title} command`)};
    public override bool? AcceptsRawInput { get; set; } = true;
    public override string? Module { get; set; } = ${csString(v.name)};
    public override string? Icon { get; set; } = ${csString(v.icon)};

    public override IEnumerable<CliCommandExample>? Examples { get; set; } =
    [
        new(${csString(`${v.name} Ada`)}, "Greets Ada"),
        new(${csString(`${v.name} list`)}, "Shows the sample items"),
    ];

    public override string? Documentation { get; set; } =
        "Give a name as the value to be greeted. The list sub-command shows how a typed table is written.";

    public override IEnumerable<ICliCommandProcessor>? Processors { get; set; } = [new ${v.pascal}ListProcessor()];

    public Task<int> HandleOutputAsync(CliProcessCommand command, ICliOutput output, CancellationToken cancellationToken)
    {
        var who = QdValueHelpers.GetPositionalText(command)?.Trim();
        output.Heading(${csString(v.title)}, level: 2);
        output.Text($"Hello, {(string.IsNullOrEmpty(who) ? "world" : who)}!");
        return Task.FromResult(0);
    }
}
`;
}

function module(v: ServerVars): string {
    return `using Qodalis.Server;
using Qodalis.Server.Abstractions;

namespace ${v.dotnetNamespace};

/// <summary>The commands of the plugin, registered together (<c>cli.AddModule(new ${v.pascal}Module())</c>).</summary>
public class ${v.pascal}Module : CliModule
{
    public override string Name => ${csString(v.name)};
    public override string Version => ${csString(PLUGIN_VERSION)};
    public override string Description => ${csString(v.description || `The ${v.title} commands`)};
    public override string? Icon => ${csString(v.icon)};
    public override IEnumerable<ICliCommandProcessor> Processors { get; } = [new Cli${v.pascal}CommandProcessor()];
}
`;
}

function pluginEntry(v: ServerVars): string {
    return `using Qodalis.Server.Plugins;

// The entry a server loads once the package is installed (from the Console's Plugin store or \`admin plugins install\`).
// For a server built in code use \`cli.AddModule(new ${v.pascal}Module())\`.
// More about what an entry can do (settings, an API, a Console page): https://cli.qodalis.com/docs/server-plugin-commands
[assembly: QdPlugin(typeof(${v.dotnetNamespace}.${v.pascal}PluginEntry), Id = ${csString(v.name)})]

namespace ${v.dotnetNamespace};

public sealed class ${v.pascal}PluginEntry : IQdPluginEntry
{
    public void Register(QdPluginContext context)
    {
        context.Builder.AddModule(new ${v.pascal}Module());
    }
}
`;
}

function testCsproj(v: ServerVars): string {
    return `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
    <IsPackable>false</IsPackable>
    <IsTestProject>true</IsTestProject>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="${TEST_SDK_VERSION}" />
    <PackageReference Include="xunit" Version="${XUNIT_VERSION}" />
    <PackageReference Include="xunit.runner.visualstudio" Version="${XUNIT_VERSION}" />
  </ItemGroup>
  <ItemGroup>
    <ProjectReference Include="..\\${xmlText(v.dotnetPackage)}.csproj" />
  </ItemGroup>
</Project>
`;
}

function test(v: ServerVars): string {
    const cls = `Cli${v.pascal}CommandProcessor`;
    return `using System.Text.Json;
using Qodalis.Server.Abstractions;
using Qodalis.Server.Abstractions.Output;
using Xunit;
using ${v.dotnetNamespace};

namespace ${v.dotnetNamespace}.Tests;

public class ${v.pascal}Tests
{
    private static async Task<string> RunAsync(ICliOutputCommandProcessor processor, CliProcessCommand command)
    {
        var output = new CliCollectingOutput();
        var code = await processor.HandleOutputAsync(command, output, CancellationToken.None);
        Assert.Equal(0, code);
        return string.Join("\\n", output.Blocks.Select(block => JsonSerializer.Serialize(block, block.GetType())));
    }

    [Fact]
    public async Task GreetsTheValue()
    {
        var text = await RunAsync(new ${cls}(), new CliProcessCommand { Command = ${csString(v.name)}, Value = "Ada" });
        Assert.Contains("Hello, Ada!", text);
    }

    [Fact]
    public async Task GreetsTheWorldWithoutAValue()
    {
        var text = await RunAsync(new ${cls}(), new CliProcessCommand { Command = ${csString(v.name)} });
        Assert.Contains("Hello, world!", text);
    }

    [Fact]
    public async Task ListsTheSampleItems()
    {
        var list = (ICliOutputCommandProcessor)new ${cls}().Processors!.First();
        var command = new CliProcessCommand { Command = "list", Args = new Dictionary<string, object> { ["limit"] = 2 } };
        var text = await RunAsync(list, command);
        Assert.Contains("alpha", text);
        Assert.DoesNotContain("gamma", text);
    }

    [Fact]
    public void ModuleRegistersTheCommand()
    {
        Assert.Equal([${csString(v.name)}], new ${v.pascal}Module().Processors.Select(p => p.Command));
    }
}
`;
}
