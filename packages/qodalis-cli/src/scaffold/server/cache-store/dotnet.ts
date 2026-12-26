import { PLUGIN_VERSION, SERVER_NUGET_VERSION, TEST_SDK_VERSION, XUNIT_VERSION } from '../versions';
import { csString, xmlText } from '../escape';
import type { ServerVars } from '../vars';
import { CONNECTION_KEY, CONNECTION_LABEL, CONNECTION_TEXT, PREFIX_DEFAULT, PREFIX_KEY, PREFIX_LABEL, PREFIX_TEXT, connectionEnv } from './shared';
import { cacheStoreDotnetReadme } from './docs';

/** The .NET package of the `cache-store` template, in `dotnet/` (paths relative to it). The tests are a project of their own in `tests/`. */
export function cacheStoreDotnetFiles(v: ServerVars, prog: string): Record<string, string> {
    return {
        [`${v.dotnetPackage}.csproj`]: csproj(v),
        '.gitignore': 'bin/\nobj/\nnupkg/\n*.user\n',
        [`${v.pascal}PluginEntry.cs`]: pluginEntry(v),
        [`${v.pascal}Store.cs`]: store(v),
        [`tests/${v.dotnetPackage}.Tests.csproj`]: testCsproj(v),
        [`tests/${v.pascal}StoreTests.cs`]: test(v),
        'README.md': cacheStoreDotnetReadme(v, prog),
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
    <PackageTags>qodalis;cli;plugin;cache</PackageTags>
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
    <PackageReference Include="Qodalis.Cli" Version="${SERVER_NUGET_VERSION}" />
  </ItemGroup>
  <ItemGroup>
    <!-- The package's icon on the Console's plugins page -->
    <AssemblyMetadata Include="QodalisCliIcon" Value="${xmlText(v.icon)}" />
  </ItemGroup>
</Project>
`;
}

function store(v: ServerVars): string {
    const cls = `${v.pascal}Store`;
    return `using System.Text;
using Qodalis.Cli.Abstractions.Cache;

namespace ${v.dotnetNamespace};

/// <summary>Options of <see cref="${cls}"/>.</summary>
public sealed class ${cls}Options
{
    /// <summary>How to reach your backend (the setting <c>${CONNECTION_KEY}</c>). Empty: the entries stay in this process.</summary>
    public string ConnectionString { get; set; } = "";

    /// <summary>Prepended to every key in the backend (the setting <c>${PREFIX_KEY}</c>), so deployments sharing one backend never see each other's entries.</summary>
    public string KeyPrefix { get; set; } = "";

    /// <summary>The in-memory sample only: at most this many entries (the oldest write goes first). Your backend has its own limits: remove it.</summary>
    public int MaxEntries { get; set; } = 10_000;

    /// <summary>The clock, in epoch milliseconds (tests move it).</summary>
    public Func<long>? Now { get; set; }
}

/// <summary>
/// The server's cache store (the contract <see cref="ICliCacheStore"/>): the core's cache does JSON, namespaces, single flight, stale-while-revalidate and
/// counters; a store only keeps entries. This one keeps them in a dictionary so that the plugin builds, runs and passes its tests as generated. Every
/// place where you talk to your backend is marked <c>BACKEND:</c>; the rest is the contract, which a real backend must keep too.
/// </summary>
public sealed class ${cls} : ICliCacheStore
{
    private sealed record Item(CliCacheStored Stored, int Bytes, long Sequence);

    private readonly ${cls}Options _options;
    private readonly Func<long> _now;
    private readonly object _gate = new();
    private long _sequence;
    private bool _started;

    // BACKEND: replace this dictionary with your client (a connection, a pool, a collection...); the methods below say what each call needs.
    private readonly Dictionary<string, Item> _items = new(StringComparer.Ordinal);

    public ${cls}(${cls}Options? options = null)
    {
        _options = options ?? new ${cls}Options();
        _now = _options.Now ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        Limits = new CliCacheLimits(_options.MaxEntries, 67_108_864);
    }

    /// <summary>
    /// What the Cache page and <c>GET /cache/stats</c> call the store. The server words it itself only for <c>memory</c>, <c>redis</c>, <c>hybrid</c> and
    /// <c>distributed</c>; any other name is shown as it is. (<c>QCLI_CACHE_BACKEND=redis|hybrid</c> makes the server fail the start unless the store has
    /// that name, so leave the variable unset for a store of your own; <c>memory</c> makes the server ignore the plugin.)
    /// </summary>
    public string Name => ${csString(v.name)};

    /// <summary>
    /// SHARED: do other copies of the server see the same entries? Keep <c>false</c> while the entries live in this process. Set <c>true</c> only when the
    /// backend is shared by every copy (Redis, a database): then the server announces nothing between copies (no <c>cache:invalidated</c> event is needed,
    /// your backend is the one truth) and uses <see cref="LockAsync"/> and <see cref="CanLock"/> (below) for the single flight of <c>GetOrCreate</c> across
    /// copies. While it is <c>false</c> and the event transport is shared (database, RabbitMQ), the server announces every delete with the event
    /// <c>cache:invalidated</c> so the other copies drop theirs.
    /// </summary>
    public bool Shared => false;

    /// <summary><see cref="KeysAsync"/> and the sizes work. Set <c>false</c> for a backend that cannot list its keys (the Console then says so).</summary>
    public bool Lists => true;

    /// <summary>The bounds of a memory store, shown by the stats. Return <c>null</c> when the backend bounds itself.</summary>
    public CliCacheLimits? Limits { get; }

    /// <summary>Set by the cache: invoke it with the key of every entry the store removed to make room (not for a delete or an expiry).</summary>
    public Action<string>? EvictionListener { get; set; }

    /// <summary>What the health entry <c>cache</c> shows as the store in use. Never the connection string.</summary>
    public string? Describe() => ${csString(`${v.name} (in memory)`)};

    /// <summary>Called once when the server starts. Connect here (or lazily on the first command); <see cref="PingAsync"/> is what proves the backend answers.</summary>
    public Task StartAsync(CliCacheStoreHost host, CancellationToken ct = default)
    {
        // BACKEND: open the connection with _options.ConnectionString.
        _started = true;
        return Task.CompletedTask;
    }

    /// <summary>Called when the server stops: close what <see cref="StartAsync"/> opened.</summary>
    public Task StopAsync(CancellationToken ct = default)
    {
        // BACKEND: close the connection.
        _started = false;
        return Task.CompletedTask;
    }

    /// <summary>
    /// The server calls it once after <see cref="StartAsync"/>: the health entry <c>cache</c> is <c>ok</c> only when it completes and <c>failing</c> (with the
    /// message) when it throws, and the cache then behaves as empty. Throw whatever your client throws when the backend does not answer.
    /// </summary>
    public Task PingAsync(CancellationToken ct = default)
    {
        if (!_started) throw new InvalidOperationException("the store has not started");
        // BACKEND: await client.PingAsync(), or any cheap command.
        return Task.CompletedTask;
    }

    // BACKEND: the entry is what you store, as JSON text if you like (Value is already JSON text). The entry lives until StaleUntil; ExpiresAt is when it
    // stops being fresh, and between the two only GetOrCreate may answer it, so the store keeps it (a TTL of StaleUntil - now in your backend).
    public Task<CliCacheStored?> GetAsync(string key, CancellationToken ct = default)
    {
        var full = _options.KeyPrefix + key;
        lock (_gate)
        {
            if (!_items.TryGetValue(full, out var item)) return Task.FromResult<CliCacheStored?>(null);
            if (_now() >= item.Stored.StaleUntil)
            {
                _items.Remove(full);
                return Task.FromResult<CliCacheStored?>(null);
            }
            return Task.FromResult<CliCacheStored?>(item.Stored);
        }
    }

    public Task SetAsync(string key, CliCacheStored entry, CancellationToken ct = default)
    {
        var full = _options.KeyPrefix + key;
        var bytes = Encoding.UTF8.GetByteCount(entry.Value);
        var evicted = new List<string>();
        lock (_gate)
        {
            if (bytes > Limits!.MaxBytes) return Task.CompletedTask;
            // BACKEND: write the entry with its tags (a set of keys per tag is the usual index), replacing the old entry and the old tags of the key.
            _items[full] = new Item(entry, bytes, ++_sequence);
            while (_items.Count > _options.MaxEntries)
            {
                var oldest = _items.Where(p => p.Key != full).OrderBy(p => p.Value.Sequence).Select(p => p.Key).FirstOrDefault();
                if (oldest is null) break;
                _items.Remove(oldest);
                evicted.Add(oldest[_options.KeyPrefix.Length..]);
            }
        }
        foreach (var gone in evicted) EvictionListener?.Invoke(gone);
        return Task.CompletedTask;
    }

    /// <summary>True when the key was there.</summary>
    public Task<bool> DeleteAsync(string key, CancellationToken ct = default)
    {
        // BACKEND: delete the key (and remove it from its tags).
        lock (_gate) return Task.FromResult(_items.Remove(_options.KeyPrefix + key));
    }

    /// <summary>
    /// Deletes every entry carrying the tag; answers how many. <paramref name="quiet"/>: the delete answers an event every copy already received, so a store
    /// that announces its own deletes (a hybrid) must not announce this one.
    /// </summary>
    public Task<int> DeleteByTagAsync(string tag, bool quiet = false, CancellationToken ct = default)
    {
        // BACKEND: a backend keeps an index (a set of keys per tag) instead of reading every entry, which is what this loop does.
        lock (_gate)
        {
            var doomed = _items.Where(p => p.Value.Stored.Tags.Contains(tag)).Select(p => p.Key).ToList();
            foreach (var full in doomed) _items.Remove(full);
            return Task.FromResult(doomed.Count);
        }
    }

    /// <summary>Deletes every entry whose key starts with the prefix; the empty prefix deletes everything of this store. Answers how many.</summary>
    public Task<int> DeleteByPrefixAsync(string prefix, bool quiet = false, CancellationToken ct = default)
    {
        // BACKEND: scan with the key pattern <KeyPrefix><prefix>* (escape the glob characters of the prefix) and delete in batches.
        lock (_gate)
        {
            var doomed = _items.Keys.Where(full => full.StartsWith(_options.KeyPrefix + prefix, StringComparison.Ordinal)).ToList();
            foreach (var full in doomed) _items.Remove(full);
            return Task.FromResult(doomed.Count);
        }
    }

    /// <summary>The keys that start with <paramref name="prefix"/> and contain <paramref name="q"/> (any case), sorted, one page (<paramref name="page"/> counts from 1) and the total. For people: the Cache page.</summary>
    public Task<(IReadOnlyList<CliCacheKeyInfo> Items, int Total)> KeysAsync(string prefix, string q, int page, int size, CancellationToken ct = default)
    {
        // BACKEND: scan the keys of this store; answer only the page asked for.
        lock (_gate)
        {
            var now = _now();
            var matching = _items
                .Select(p => (Key: p.Key[_options.KeyPrefix.Length..], Item: p.Value))
                .Where(x => x.Key.StartsWith(prefix, StringComparison.Ordinal) && now < x.Item.Stored.StaleUntil && (string.IsNullOrEmpty(q) || x.Key.Contains(q, StringComparison.OrdinalIgnoreCase)))
                .OrderBy(x => x.Key, StringComparer.Ordinal)
                .ToList();
            var from = Math.Max(0, (page - 1) * size);
            IReadOnlyList<CliCacheKeyInfo> items = [.. matching.Skip(from).Take(size).Select(x => new CliCacheKeyInfo(x.Key, x.Item.Bytes, Iso(x.Item.Stored.ExpiresAt), [.. x.Item.Stored.Tags]))];
            return Task.FromResult((items, matching.Count));
        }
    }

    /// <summary>Entries and bytes of the store, and per namespace (the text of a key before its first <c>:</c>, <c>default</c> without one).</summary>
    public Task<CliCacheStoreStats> StatsAsync(CancellationToken ct = default)
    {
        // BACKEND: a backend that cannot count cheaply may sample or keep counters; Lists = false answers zeros.
        lock (_gate)
        {
            var now = _now();
            var live = _items.Where(p => now < p.Value.Stored.StaleUntil).ToList();
            var namespaces = live
                .GroupBy(p => CliCacheLimitsAndNames.NamespaceOf(p.Key[_options.KeyPrefix.Length..]), StringComparer.Ordinal)
                .OrderBy(g => g.Key, StringComparer.Ordinal)
                .Select(g => new CliCacheStoreNamespace(g.Key, g.Count(), g.Sum(p => (long)p.Value.Bytes)))
                .ToList();
            return Task.FromResult(new CliCacheStoreStats(live.Count, live.Sum(p => (long)p.Value.Bytes), namespaces));
        }
    }

    // A shared store also implements the cross-copy lock of GetOrCreate: CanLock is true and LockAsync returns the release function, or null when someone
    // else holds the lock. In Redis it is SET <key> <token> NX PX <ms>, released by a compare-and-delete so a late release never frees another holder:
    //
    // public bool CanLock => true;
    // public Task<Func<Task>?> LockAsync(string key, int milliseconds, CancellationToken ct = default) { ... }

    private static string Iso(long epochMs) => DateTimeOffset.FromUnixTimeMilliseconds(epochMs).UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture);
}
`;
}

function pluginEntry(v: ServerVars): string {
    const cls = `${v.pascal}Store`;
    return `using Microsoft.Extensions.DependencyInjection;
using Qodalis.Cli.Abstractions.Config;
using Qodalis.Cli.Cache;
using Qodalis.Cli.Plugins;

// The entry a server loads once the package is installed (from the Console's Plugin store or \`admin plugins install\`), or \`cli.AddPlugin<${v.pascal}PluginEntry>(options)\`
// in code: it hands the server a cache store. Two plugins providing one is an error that names both; QCLI_CACHE_BACKEND=memory makes the server ignore the
// store. The health entry \`cache\` is registered by the server and is ok once PingAsync of the store answered.
// More about what an entry can do (settings, an API, a Console page): https://cli.qodalis.com/docs/server-plugin-commands
[assembly: CliPlugin(typeof(${v.dotnetNamespace}.${v.pascal}PluginEntry), Id = ${csString(v.name)})]

namespace ${v.dotnetNamespace};

public sealed class ${v.pascal}PluginEntry : ICliPluginEntry
{
    public const string DefaultKeyPrefix = ${csString(PREFIX_DEFAULT)};

    /// <summary>The settings the Console edits (<c>config set ${v.name}.settings.&lt;key&gt;</c>).</summary>
    public static IReadOnlyList<CliConfigSettingDefinition> Settings =>
    [
        new()
        {
            Key = ${csString(CONNECTION_KEY)}, Label = ${csString(CONNECTION_LABEL)}, Type = CliConfigEntryTypes.Secret, RequiresRestart = true,
            Description = ${csString(`${CONNECTION_TEXT}. Default: the environment variable ${connectionEnv(v)}`)},
        },
        new()
        {
            Key = ${csString(PREFIX_KEY)}, Label = ${csString(PREFIX_LABEL)}, Type = CliConfigEntryTypes.String, Default = DefaultKeyPrefix, RequiresRestart = true, Validation = new CliConfigValidation { Max = 200 },
            Description = ${csString(PREFIX_TEXT)},
        },
    ];

    public void Register(CliPluginContext context)
    {
        var settings = context.BootSettings(new CliPluginSettingsOptions { Title = ${csString(v.title)}, Description = ${csString(`The ${v.title} cache store of the server`)}, Settings = [.. Settings] });
        var connectionString = settings.Text(${csString(CONNECTION_KEY)}) is { Length: > 0 } c ? c : Environment.GetEnvironmentVariable(${csString(connectionEnv(v))})?.Trim() ?? "";
        // BACKEND: when the plugin cannot work without a connection string, mark Required = true on that setting and stop here:
        //   if (connectionString.Length == 0) { context.NeedsConfiguration(${csString(CONNECTION_KEY)}); return; }
        // The server then keeps its memory cache and the plugin waits for the setting.
        var prefix = KeyPrefix(settings.Text(${csString(PREFIX_KEY)}), context.Builder.ServerOptions.ResolveDeploymentId());
        context.Builder.Services.AddCliCacheStore(_ => new ${cls}(new ${cls}Options { ConnectionString = connectionString, KeyPrefix = prefix }));
    }

    /// <summary>The key prefix: the setting when given, else <c>qcli:cache:&lt;id&gt;:</c> (the deployment id is <c>default</c> when the host sets none).</summary>
    public static string KeyPrefix(string? setting, string? deploymentId)
    {
        if (!string.IsNullOrWhiteSpace(setting) && setting != DefaultKeyPrefix) return setting;
        return $"{DefaultKeyPrefix}{(string.IsNullOrEmpty(deploymentId) ? "default" : deploymentId)}:";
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
    const cls = `${v.pascal}Store`;
    return `using System.Text;
using System.Text.Json;
using Qodalis.Cli.Abstractions.Cache;
using Xunit;
using ${v.dotnetNamespace};

namespace ${v.dotnetNamespace}.Tests;

/// <summary>
/// What the server's cache needs from any store, written against the contract (<see cref="ICliCacheStore"/>): when you replace the in-memory sample with your
/// backend, these tests must still pass (point <c>Make</c> at a test instance of it; keep the clock injectable or use short real sleeps).
/// </summary>
public class ${cls}Tests
{
    private long _now = 1_000_000;

    private ${cls} Make(string keyPrefix = "", int maxEntries = 10_000, string connectionString = "") =>
        new(new ${cls}Options { Now = () => _now, KeyPrefix = keyPrefix, MaxEntries = maxEntries, ConnectionString = connectionString });

    private CliCacheStored Entry(object? value, long? expiresIn = null, long? staleIn = null, params string[] tags) => new()
    {
        Value = JsonSerializer.Serialize(value),
        WrittenAt = _now,
        ExpiresAt = _now + (expiresIn ?? 60_000),
        StaleUntil = _now + (staleIn ?? expiresIn ?? 60_000),
        Tags = tags,
    };

    private static int Size(string json) => Encoding.UTF8.GetByteCount(json);

    [Fact]
    public void NamesItselfAndSaysWhetherCopiesShareItAndWhetherItLists()
    {
        ICliCacheStore store = Make();
        Assert.Equal(${csString(v.name)}, store.Name);
        Assert.False(store.Shared);
        Assert.True(store.Lists);
        Assert.False(string.IsNullOrEmpty(store.Describe()));
    }

    [Fact]
    public void DescribeNeverCarriesTheConnectionString()
    {
        ICliCacheStore store = Make(connectionString: "secret://user:hunter2@host");
        Assert.DoesNotContain("hunter2", store.Describe());
    }

    [Fact]
    public async Task PingCompletesOnceTheStoreStartedAndThrowsBefore()
    {
        ICliCacheStore store = Make();
        await Assert.ThrowsAsync<InvalidOperationException>(() => store.PingAsync());
        await store.StartAsync(new CliCacheStoreHost("a", null!));
        await store.PingAsync();
        await store.StopAsync();
        await Assert.ThrowsAsync<InvalidOperationException>(() => store.PingAsync());
    }

    [Fact]
    public async Task ReturnsWhatWasStoredAndNullForAKeyThatIsNotThere()
    {
        var store = Make();
        var stored = Entry(new { n = 1 }, null, null, "t") with { SlidingMs = 5000, MaxExpiresAt = _now + 90_000 };
        await store.SetAsync("a:1", stored);
        var read = (await store.GetAsync("a:1"))!;
        Assert.Equal(stored.Value, read.Value);
        Assert.Equal((stored.WrittenAt, stored.ExpiresAt, stored.StaleUntil, stored.SlidingMs, stored.MaxExpiresAt), (read.WrittenAt, read.ExpiresAt, read.StaleUntil, read.SlidingMs, read.MaxExpiresAt));
        Assert.Equal(["t"], read.Tags);
        Assert.Null(await store.GetAsync("a:2"));
    }

    [Fact]
    public async Task AWriteReplacesTheEntryAndItsTags()
    {
        var store = Make();
        await store.SetAsync("k", Entry(1, null, null, "old"));
        await store.SetAsync("k", Entry(2, null, null, "new"));
        Assert.Equal(0, await store.DeleteByTagAsync("old"));
        Assert.Equal("2", (await store.GetAsync("k"))!.Value);
        Assert.Equal(1, await store.DeleteByTagAsync("new"));
    }

    [Fact]
    public async Task KeepsAnEntryUntilStaleUntilAndDropsItAfter()
    {
        var store = Make();
        await store.SetAsync("k", Entry("v", 10_000, 40_000));
        _now += 20_000;
        Assert.NotNull(await store.GetAsync("k")); // stale, not gone: only GetOrCreate may answer it
        _now += 25_000;
        Assert.Null(await store.GetAsync("k"));
    }

    [Fact]
    public async Task DeleteAnswersWhetherTheKeyWasThere()
    {
        var store = Make();
        await store.SetAsync("k", Entry(1));
        Assert.True(await store.DeleteAsync("k"));
        Assert.False(await store.DeleteAsync("k"));
        Assert.Null(await store.GetAsync("k"));
    }

    [Fact]
    public async Task DeleteByTagRemovesTheEntriesWithTheTagAndCountsThem()
    {
        var store = Make();
        await store.SetAsync("a:1", Entry(1, null, null, "x", "y"));
        await store.SetAsync("a:2", Entry(2, null, null, "x"));
        await store.SetAsync("b:1", Entry(3, null, null, "y"));
        Assert.Equal(2, await store.DeleteByTagAsync("x"));
        Assert.Null(await store.GetAsync("a:1"));
        Assert.NotNull(await store.GetAsync("b:1"));
        Assert.Equal(0, await store.DeleteByTagAsync("x"));
    }

    [Fact]
    public async Task DeleteByPrefixRemovesTheKeysUnderThePrefixAndTheEmptyPrefixRemovesEverything()
    {
        var store = Make();
        await store.SetAsync("a:1", Entry(1));
        await store.SetAsync("a:2", Entry(2));
        await store.SetAsync("b:1", Entry(3));
        Assert.Equal(2, await store.DeleteByPrefixAsync("a:"));
        Assert.NotNull(await store.GetAsync("b:1"));
        Assert.Equal(1, await store.DeleteByPrefixAsync(""));
        Assert.Equal(0, (await store.StatsAsync()).Entries);
    }

    [Fact]
    public async Task KeysAreSortedFilteredByPrefixAndQPagedFrom1WithTheTotalAndExpiredOnesAreNotListed()
    {
        var store = Make();
        foreach (var key in new[] { "a:3", "a:1", "a:2", "b:1", "a:Zed" }) await store.SetAsync(key, Entry(key, null, null, "t"));
        await store.SetAsync("a:old", Entry(0, 1));
        _now += 10;
        var all = await store.KeysAsync("", "", 1, 100);
        Assert.Equal(5, all.Total);
        Assert.Equal(["a:1", "a:2", "a:3", "a:Zed", "b:1"], all.Items.Select(i => i.Key));
        Assert.Equal(Size(JsonSerializer.Serialize("a:1")), all.Items[0].Bytes);
        Assert.Equal(["t"], all.Items[0].Tags);
        Assert.EndsWith("Z", all.Items[0].ExpiresAt);
        var page2 = await store.KeysAsync("a:", "", 2, 2);
        Assert.Equal(4, page2.Total);
        Assert.Equal(["a:3", "a:Zed"], page2.Items.Select(i => i.Key));
        Assert.Equal(["a:Zed"], (await store.KeysAsync("", "ZED", 1, 10)).Items.Select(i => i.Key));
    }

    [Fact]
    public async Task StatsCountEntriesAndBytesPerNamespaceTheTextBeforeTheFirstColonAndDefaultWithoutOne()
    {
        var store = Make();
        await store.SetAsync("a:1", Entry("xx"));
        await store.SetAsync("a:2", Entry("yyy"));
        await store.SetAsync("plain", Entry("é"));
        var stats = await store.StatsAsync();
        long Bytes(string value) => Size(JsonSerializer.Serialize(value));
        Assert.Equal(3, stats.Entries);
        Assert.Equal(Bytes("xx") + Bytes("yyy") + Bytes("é"), stats.Bytes);
        Assert.Equal([new CliCacheStoreNamespace("a", 2, Bytes("xx") + Bytes("yyy")), new CliCacheStoreNamespace("default", 1, Bytes("é"))], stats.Namespaces);
    }

    [Fact]
    public async Task TheKeyPrefixStaysInsideTheStoreKeysComeBackWithoutIt()
    {
        var store = Make("qcli:cache:prod:");
        await store.SetAsync("a:1", Entry(1));
        Assert.Equal(["a:1"], (await store.KeysAsync("", "", 1, 10)).Items.Select(i => i.Key));
        Assert.True(await store.DeleteAsync("a:1"));
    }

    [Fact]
    public async Task RemovesTheOldestWriteWhenOverMaxEntriesAndTellsTheEvictionListener()
    {
        var store = Make(maxEntries: 2);
        var evicted = new List<string>();
        store.EvictionListener = evicted.Add;
        await store.SetAsync("a", Entry(1));
        await store.SetAsync("b", Entry(2));
        await store.SetAsync("c", Entry(3));
        Assert.Equal(["a"], evicted);
        Assert.Null(await store.GetAsync("a"));
        Assert.NotNull(await store.GetAsync("c"));
    }

    [Fact]
    public void TheKeyPrefixDefaultsToTheDeploymentId()
    {
        Assert.Equal("qcli:cache:default:", ${v.pascal}PluginEntry.KeyPrefix("", null));
        Assert.Equal("qcli:cache:staging:", ${v.pascal}PluginEntry.KeyPrefix("", "staging"));
        Assert.Equal("mine:", ${v.pascal}PluginEntry.KeyPrefix("mine:", "staging"));
    }
}
`;
}
