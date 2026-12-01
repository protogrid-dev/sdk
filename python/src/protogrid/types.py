"""Wire types of the protogrid REST API (TypedDicts: zero-copy over the JSON).

Hand-written to match the platform's descriptor contract; the SDK carries no server-specific
knowledge (design rule: SDKs are server-agnostic).
"""
from __future__ import annotations

from typing import Any, Literal, TypedDict, final

ConnectionClass = Literal["R0", "R1", "R2", "L0", "unknown"]
AuthType = Literal["none", "api_key", "oauth2", "unknown"]
ConnectionTarget = Literal["mcpServers", "vscode", "cursor", "claude-code-cli", "codex-toml", "opencode", "gemini", "goose"]
#: Raised when a dependency check fails (never on a warning). No flag is not "no vulnerabilities":
#: remote-only servers publish no package.
QualityFlag = Literal["known-vulns", "outdated-mcp-sdk", "hidden-text", "tool-poisoning"]
# MCP extensions a server uses: apps (UI views), skills, tasks, events.
Extension = Literal["apps", "skills", "tasks", "events"]
TrustFlag = Literal["multi-version-spam", "duplicate-repo", "no-repository", "no-connection", "deprecated", "unreachable", "blocked", "deleted"]

#: Reverse-DNS namespace of protogrid.dev under ``_meta``.
META_NS = "dev.protogrid"


class NextAction(TypedDict, total=False):
    action: str
    description: str
    href: str
    arguments: dict[str, Any]


class MatchedTool(TypedDict):
    name: str
    description: str


class _SearchResultOptional(TypedDict, total=False):
    # Present from registries that compute quality (protogrid, 2026-09-24 on).
    quality_score: int | None
    quality_label: str  # strong, good, needs work, poor, new, not scored
    # Quality flags from failing dependency checks, and a verified owner (not an audit; never ranking).
    quality_flags: list[QualityFlag]
    owner_verified: bool
    # Charges per call: "listed" with prices in an x402 Bazaar, "declared" by the server; None when nothing says so.
    payment: Literal["listed", "declared"] | None
    # MCP extensions the server uses (registries from 2026-11-30 on).
    extensions: list[Extension]


class SearchResult(_SearchResultOptional):
    name: str
    title: str | None
    description: str
    connection_class: ConnectionClass
    autonomous: bool
    human_steps: list[str]
    categories: list[str]
    trust_score: int | None
    trust_flags: list[str]
    tool_count: int
    score: float
    matched_tools: list[MatchedTool]


class SearchResponse(TypedDict):
    query: str
    mode: str
    count: int
    results: list[SearchResult]
    next_actions: list[NextAction]


class SecretRef(TypedDict):
    name: str
    where: str


class _RemoteUrl(TypedDict):
    url: str


@final
class RemoteEntry(_RemoteUrl, total=False):
    type: Literal["http", "sse"]
    headers: dict[str, str]


class _PackageCommand(TypedDict):
    command: str


@final
class PackageEntry(_PackageCommand, total=False):
    args: list[str]
    env: dict[str, str]


#: An entry has ``url`` (a remote) or ``command`` (a package): ``"url" in entry`` tells them apart.
McpServersEntry = RemoteEntry | PackageEntry

# The functional form, because the JSON key "class" is a Python keyword.
_ConnectionFields = TypedDict(
    "_ConnectionFields",
    {
        "server": str,
        "key": str,
        "kind": Literal["remote", "package", "bundle"],
        "class": ConnectionClass,
        "autonomous": bool,
        "human_steps": list[str],
        "target": ConnectionTarget,
        "content_type": Literal["application/json", "text/plain"],
        "connection": Any,
        "secrets": list[SecretRef],
        "placeholders": str,
        "next_actions": list[NextAction],
    },
)


class ConnectionResponse(_ConnectionFields, total=False):
    auth_type: AuthType
    oauth: dict[str, Any]


class ToolEntry(TypedDict):
    name: str
    title: str | None
    description: str
    input_schema: Any
    output_schema: Any
    annotations: Any
    source: Literal["probe", "publisher"]
    observed_at: str


class ListToolsResponse(TypedDict):
    server: str
    count: int
    tools: list[ToolEntry]
    next_cursor: str | None
    next_actions: list[NextAction]


Descriptor = dict[str, Any]
"""``{"server": <official server.json>, "_meta": {...}, "next_actions": [...]}``."""


# --- On-demand checks (POST /v1/check): one credential-free probe of a remote MCP server URL ---

CheckStatus = Literal["queued", "running", "done", "failed"]
ReadinessStatus = Literal["pass", "warn", "fail", "na", "unknown", "manual"]


class ReadinessItem(TypedDict):
    id: str
    directory: Literal["claude", "openai"]
    title: str
    level: Literal["must", "should"]
    #: ``heuristic`` items only ask for a review; ``manual`` ones nobody can see from outside.
    kind: Literal["auto", "heuristic", "manual"]
    #: The directory documentation page the requirement comes from.
    source: str
    status: ReadinessStatus
    detail: str


class DirectoryReadiness(TypedDict):
    directory: Literal["claude", "openai"]
    name: str
    checked_on: str
    docs: str
    items: list[ReadinessItem]
    summary: dict[str, int]


class CheckResult(TypedDict):
    checked_at: str
    url: str
    #: Catalog server whose remote has this URL.
    server: str | None
    #: outcome, protocol, a summary of the OAuth metadata, the tools without schemas, redirects.
    probe: dict[str, Any]
    #: score, label (good, needs work, poor, not scored), components, checks, drivers.
    quality: dict[str, Any]
    readiness: list[DirectoryReadiness]


class _CheckResponseOptional(TypedDict, total=False):
    #: Present once ``status`` is ``done``.
    result: CheckResult
    error: str


class CheckResponse(_CheckResponseOptional):
    id: str
    status: CheckStatus
    url: str
    requested_at: str
    finished_at: str | None
    server: str | None
    #: Shareable result page on the portal.
    page: str
    disclaimer: str
    next_actions: list[NextAction]


class QualityCheck(TypedDict):
    id: str
    category: Literal["protocol", "auth", "hygiene", "stability", "dependencies"]
    status: Literal["pass", "warn", "fail", "na"]
    detail: str


class _QualityOptional(TypedDict, total=False):
    flags: list[QualityFlag]


class Quality(_QualityOptional):
    """The descriptor's quality block (``_meta["dev.protogrid/quality"]``): observed signals, not an audit."""

    score: int | None
    label: str
    components: dict[str, int | None] | None
    checks: list[QualityCheck]
    #: Non-passing checks: ``-id`` for failures, ``~id`` for warnings, worst first.
    drivers: list[str]
    tool_count: int | None
    token_estimate: int | None
    #: Hash of the current tool set; pin it to notice any change before trusting new definitions.
    tools_hash: str | None
    tools_changed_at: str | None
    computed_at: str | None
    disclaimer: str


class Owner(TypedDict):
    verified: bool
    method: Literal["github", "dns"] | None
    since: str | None


class QualityDay(TypedDict):
    day: str
    score: int | None


class QualityResponse(TypedDict):
    server: str
    quality: Quality
    blocked: bool
    owner: Owner
    history: list[QualityDay]
    next_actions: list[NextAction]


class ToolChange(TypedDict):
    tool: str
    kind: Literal["added", "removed", "changed"]
    observed_at: str
    #: Which parts changed: description, inputSchema, outputSchema, annotations, title.
    fields: list[str]
    description_before: str | None
    description_after: str | None
    #: Word overlap of the two descriptions (0-1); low values mean the meaning may have changed.
    description_similarity: float | None
    #: Sites this change named that the server never named before.
    new_links: list[str]
    #: The ``serverInfo.version`` the server reported with this change; None when it reported none.
    server_version: str | None
    #: True when neither the reported version nor the registry's latest version moved; None when unknown.
    silent: bool | None
    before_hash: str | None
    after_hash: str | None


GateRule = Literal["listing", "min_quality", "min_trust", "no_fail", "exclude_quality_flags", "exclude_flags", "class", "owner_verified", "paid"]


class GateFailure(TypedDict):
    rule: GateRule
    detail: str


#: ``pass`` and ``class`` are Python keywords, hence the functional form. ``pass`` is False when any rule broke; a
#: blocked or deleted listing never passes. Pin ``tools_hash`` to notice when the tools change after the gate passed.
GateResponse = TypedDict(
    "GateResponse",
    {
        "server": str,
        "pass": bool,
        "failed": "list[GateFailure]",
        "rules": "dict[str, Any]",
        "quality": "dict[str, Any]",
        "trust": "dict[str, Any]",
        "class": "ConnectionClass",
        "owner_verified": bool,
        "payment": "Literal['listed', 'declared'] | None",
        "tools_hash": "str | None",
        "next_actions": "list[NextAction]",
    },
)


class ChangesResponse(TypedDict):
    server: str
    count: int
    changes: list[ToolChange]
    #: Pass as ``before`` to read the next page; None at the end.
    next_before: int | None
    next_actions: list[NextAction]


class DependencyAdvisory(TypedDict):
    id: str
    aliases: list[str]
    #: CRITICAL, HIGH, MODERATE or LOW when rated; None when unrated.
    severity: str | None
    summary: str | None
    package: str
    version: str
    relation: Literal["self", "direct", "indirect"]
    fixed_in: str | None
    #: The advisory belongs to the official MCP SDK.
    mcp_sdk: bool
    url: str


class DependencyPackage(TypedDict):
    registry: Literal["npm", "pypi"]
    name: str
    version: str
    #: ``pending`` until the graph is read and matched, ``unknown`` when the resolver does not know the version.
    status: Literal["resolved", "incomplete", "pending", "unknown"]
    dependency_count: int
    mcp_sdk: dict[str, str] | None
    resolved_at: str | None
    advisories_checked_at: str | None
    advisories: list[DependencyAdvisory]


class DependenciesResponse(TypedDict):
    server: str
    packages: list[DependencyPackage]
    attribution: str
    next_actions: list[NextAction]
