<template>
    <div>
        <div class="slop-row slop-mb-2">
            <span class="slop-status">
                <span class="slop-dot" :class="store.connected ? 'slop-dot-green' : 'slop-dot-red'"></span>
                {{ store.connected ? "Connected" : "Reconnecting..." }}
            </span>
        </div>

        <h1 class="page-title">
            <span class="slop-text-gradient">Home</span>
        </h1>

        <div class="summary-row">
            <div
                v-for="tile in tiles"
                :key="tile.key"
                class="slop-card slop-stat-card"
                :class="[ tile.borderClass, { active: store.ui.statusFilter === tile.filterKey } ]"
                @click="toggleStatusFilter(tile.filterKey)"
            >
                <div class="slop-row-between slop-mb-1">
                    <span class="slop-icon-box">{{ tile.icon }}</span>
                    <span class="slop-dot" :class="tile.dotClass"></span>
                </div>
                <div class="summary-value" :class="tile.valueClass">{{ tile.count }}</div>
                <div class="summary-label">{{ tile.label }}</div>
                <div class="slop-stat-delta" :class="tile.deltaClass">{{ tile.delta }}</div>
            </div>
        </div>

        <!-- Agentic alerts (at least 3, per the framework's holy checklist) -->
        <div class="alerts-column">
            <div v-if="exitedCount > 0" class="slop-alert slop-alert-warning slop-border-l-amber">
                <div><strong>{{ exitedCount }}</strong> stack{{ exitedCount > 1 ? "s" : "" }} exited.</div>
                <button class="slop-btn slop-btn-ghost slop-btn-sm" @click="toggleStatusFilter('exited')">Inspect</button>
            </div>
            <div v-if="offlineAgents > 0" class="slop-alert slop-alert-critical slop-border-l-pink">
                <div><strong>{{ offlineAgents }}</strong> agent{{ offlineAgents > 1 ? "s" : "" }} offline.</div>
            </div>
            <!-- Prometheus configured: status alert with an inline editor to change the URL later -->
            <div v-if="store.prometheusURL" class="slop-alert slop-alert-emerald slop-border-l-emerald prom-alert">
                <div class="prom-alert-body">
                    <div>Fleet telemetry streaming from <span class="mono">{{ store.prometheusURL }}</span>.</div>
                    <div v-if="editingProm" class="prom-edit-row">
                        <input
                            v-model="promURLInput"
                            type="text"
                            class="input mono"
                            placeholder="http://prometheus.footprints.vpn"
                            @keyup.enter="savePromURL"
                        />
                        <button class="btn btn-primary btn-small" :disabled="savingProm || !promURLInput.trim()" @click="savePromURL">Save</button>
                        <button class="btn btn-small" @click="editingProm = false">Cancel</button>
                    </div>
                </div>
                <button
                    class="slop-btn slop-btn-ghost slop-btn-sm"
                    :title="'Change the Prometheus URL'"
                    @click="startEditProm"
                >
                    Edit
                </button>
            </div>
        </div>

        <!-- Agents Overview -->
        <div class="card agents-overview">
            <div class="agents-header">
                <div class="agents-title">
                    Agents Overview
                    <span class="pill pill-inactive beta-pill">beta</span>
                </div>
                <div class="faint agents-sub">CPU · Memory · Disk per agent — click a card for history &amp; containers</div>
            </div>

            <!-- Prometheus not configured -->
            <div v-if="!store.prometheusURL" class="prom-setup">
                <div class="muted" style="margin-bottom: 10px;">
                    CPU and memory come from docker stats. Configure a Prometheus server for disk,
                    i/o and uptime as well:
                </div>
                <div class="prom-setup-row">
                    <input
                        v-model="promURLInput"
                        type="text"
                        class="input mono"
                        placeholder="http://prometheus.footprints.vpn"
                        @keyup.enter="savePromURL"
                    />
                    <button class="btn btn-primary" :disabled="savingProm" @click="savePromURL">Save</button>
                </div>
                <div v-if="promError" class="form-error">{{ promError }}</div>
            </div>

            <!-- Configured but no node_exporter data -->
            <div v-else-if="!anyStats" class="prom-setup">
                <div class="muted">
                    No node_exporter data found at <span class="mono">{{ store.prometheusURL }}</span> — showing docker stats instead.
                    <span v-if="store.promStatsError" class="form-error">{{ store.promStatsError }}</span>
                </div>
                <button class="btn btn-small" style="margin-top: 10px;" @click="editPromURL">Change URL</button>
            </div>

            <div class="agents-grid">
                <div
                    v-for="(agent, index) in agents"
                    :key="agent.key"
                    class="slop-card agent-card"
                    :class="borderCycle[index % borderCycle.length]"
                >
                    <div class="agent-card-header">
                        <span class="slop-dot" :class="agent.online ? 'slop-dot-green' : 'slop-dot-red'"></span>
                        <div>
                            <div class="agent-name mono">{{ agent.host || agent.label }}</div>
                            <div class="agent-sub faint mono">{{ agent.subtitle }}</div>
                        </div>
                        <span style="flex: 1;"></span>
                        <span class="agent-status muted">{{ agent.statusText }}</span>
                        <span
                            v-if="agent.uptime"
                            class="slop-badge"
                            :class="agent.online ? 'slop-badge-emerald' : 'slop-badge-pink'"
                        >up {{ agent.uptime }}</span>
                    </div>

                    <template v-if="agent.stats">
                        <!-- CPU -->
                        <div class="stat-row">
                            <div class="stat-label mono">CPU</div>
                            <div class="stat-bar-track">
                                <div class="stat-bar" :class="barClass(agent.cpuPercent)" :style="{ width: (agent.cpuPercent ?? 0) + '%' }"></div>
                            </div>
                            <div class="stat-value mono">{{ agent.cpuPercent !== null ? Math.round(agent.cpuPercent) + "%" : "—" }}</div>
                        </div>
                        <div class="stat-detail faint mono">
                            {{ agent.cpuDetail }}
                        </div>

                        <!-- Memory -->
                        <div class="stat-row">
                            <div class="stat-label mono">Memory</div>
                            <div class="stat-bar-track">
                                <div class="stat-bar" :class="barClass(agent.memPercent)" :style="{ width: (agent.memPercent ?? 0) + '%' }"></div>
                            </div>
                            <div class="stat-value mono">{{ agent.memPercent !== null ? Math.round(agent.memPercent) + "%" : "—" }}</div>
                        </div>
                        <div class="stat-detail faint mono">
                            {{ agent.memDetail }}
                        </div>

                        <!-- Disk (prometheus only) -->
                        <div class="stat-row">
                            <div class="stat-label mono">Disk /</div>
                            <div class="stat-bar-track">
                                <div class="stat-bar" :class="barClass(agent.diskPercent)" :style="{ width: (agent.diskPercent ?? 0) + '%' }"></div>
                            </div>
                            <div class="stat-value mono">{{ agent.diskPercent !== null ? Math.round(agent.diskPercent) + "%" : "—" }}</div>
                        </div>
                        <div class="stat-detail faint mono">
                            {{ agent.diskDetail }}
                        </div>
                    </template>
                    <div v-else class="stat-detail faint mono" style="padding: 10px 0;">
                        {{ agent.online ? "No statistics available for this host." : "Agent offline." }}
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import {
    emit,
    endpointDisplayName,
    endpointHost,
    promStatsKeyFor,
    store,
    toastRes,
    type DockerStatItem,
    type HostStats,
    type Res,
    type StackSimple,
} from "../store";
import { CREATED_FILE, CREATED_STACK, EXITED, RUNNING } from "../../../common/util-common";

const promURLInput = ref("");
const savingProm = ref(false);
const promError = ref("");
const editingProm = ref(false);

function startEditProm() {
    promURLInput.value = store.prometheusURL;
    editingProm.value = true;
}

const borderCycle = [
    "slop-border-l-emerald",
    "slop-border-l-amber",
    "slop-border-l-indigo",
];

const exitedCount = computed(() => allStacks.value.filter((s) => s.status === EXITED).length);

const offlineAgents = computed(() => {
    const endpoints = Object.keys(store.agentList).filter((e) => e);
    return endpoints.filter((endpoint) => store.agentStatusList[endpoint] !== "online").length;
});

const tiles = computed(() => {
    const list = allStacks.value;
    const running = list.filter((s) => s.status === RUNNING).length;
    const inactive = list.filter((s) => s.status === CREATED_FILE || s.status === CREATED_STACK).length;
    const total = list.length;

    return [
        {
            key: "running",
            label: "Active",
            icon: "⚡",
            count: running,
            filterKey: "running",
            borderClass: "slop-border-l-emerald",
            dotClass: "slop-dot-green",
            valueClass: "",
            delta: total > 0 ? Math.round((running / total) * 100) + "% of fleet" : "0% of fleet",
            deltaClass: "",
        },
        {
            key: "exited",
            label: "Exited",
            icon: "🔥",
            count: exitedCount.value,
            filterKey: "exited",
            borderClass: "slop-border-l-amber",
            dotClass: exitedCount.value > 0 ? "slop-dot-red" : "slop-dot-green",
            valueClass: exitedCount.value > 0 ? "value-bad" : "",
            delta: exitedCount.value > 0 ? "needs attention" : "all clear",
            deltaClass: exitedCount.value > 0 ? "slop-delta-warn" : "",
        },
        {
            key: "inactive",
            label: "Inactive",
            icon: "💎",
            count: inactive,
            filterKey: "inactive",
            borderClass: "slop-border-l-indigo",
            dotClass: "slop-dot-purple",
            valueClass: "",
            delta: inactive > 0 ? "awaiting deploy" : "nothing pending",
            deltaClass: inactive > 0 ? "slop-delta-neutral" : "",
        },
    ];
});

const allStacks = computed<StackSimple[]>(() => {
    const list : StackSimple[] = [];
    for (const stackName in store.stackList) {
        list.push(store.stackList[stackName]);
    }
    for (const endpoint in store.allAgentStackList) {
        const instance = store.allAgentStackList[endpoint];
        for (const stackName in instance.stackList) {
            list.push(instance.stackList[stackName]);
        }
    }
    return list;
});

interface AgentCard {
    key : string;
    host : string;
    label : string;
    subtitle : string;
    online : boolean;
    statusText : string;
    uptime : string;
    stats : HostStats | null;
    cpuPercent : number | null;
    cpuDetail : string;
    memPercent : number | null;
    memDetail : string;
    diskPercent : number | null;
    diskDetail : string;
}

/**
 * Parse a docker stats percentage like "8.05%" or "-0.12%"
 */
function parsePercent(s : string | undefined) : number | null {
    if (!s) {
        return null;
    }
    const match = s.match(/(-?[\d.]+)%/);
    return match ? parseFloat(match[1]) : null;
}

/**
 * Parse a docker stats byte value like "1.23GiB", "512MiB" or "0B"
 */
function parseBytes(s : string | undefined) : number | null {
    if (!s) {
        return null;
    }
    const match = s.match(/^([\d.]+)\s*(B|KiB|MiB|GiB|TiB)/i);
    if (!match) {
        return null;
    }
    const value = parseFloat(match[1]);
    const unit = match[2].toLowerCase();
    const mult : Record<string, number> = {
        b: 1,
        kib: 1024 ** 1,
        mib: 1024 ** 2,
        gib: 1024 ** 3,
        tib: 1024 ** 4,
    };
    return value * (mult[unit] || 1);
}

/**
 * Parse a docker stats memory cell like "1.23GiB / 3.66GiB"
 */
function parseMemUsage(s : string | undefined) : { used : number | null, total : number | null } {
    if (!s) {
        return { used: null,
            total: null };
    }
    const parts = s.split("/").map((p) => p.trim());
    return {
        used: parseBytes(parts[0]),
        total: parseBytes(parts[1]),
    };
}

/**
 * Aggregate per-container docker stats into host-level approximations.
 * Docker CPUPerc is relative to the whole host capacity, so the sum approximates host load.
 */
function aggregateDockerStats(items : Record<string, DockerStatItem>) : {
    cpuPercent : number | null,
    memUsedBytes : number | null,
    memTotalBytes : number | null,
    memPercent : number | null,
    containerCount : number,
} {
    let cpu = 0;
    let cpuSeen = false;
    let memUsed = 0;
    let memUsedSeen = false;
    let memTotal = 0;
    let memPercMax = 0;
    let memPercSeen = false;
    let count = 0;

    for (const item of Object.values(items)) {
        count++;
        const cpuPerc = parsePercent(item.CPUPerc);
        if (cpuPerc !== null) {
            cpu += cpuPerc;
            cpuSeen = true;
        }
        const mem = parseMemUsage(item.MemUsage);
        if (mem.used !== null) {
            memUsed += mem.used;
            memUsedSeen = true;
        }
        if (mem.total !== null && mem.total > memTotal) {
            memTotal = mem.total;
        }
        const memPerc = parsePercent(item.MemPerc);
        if (memPerc !== null) {
            memPercMax = Math.max(memPercMax, memPerc);
            memPercSeen = true;
        }
    }

    let memPercent : number | null = null;
    if (memUsedSeen && memTotal > 0) {
        memPercent = (memUsed / memTotal) * 100;
    } else if (memPercSeen) {
        memPercent = memPercMax;
    }

    return {
        cpuPercent: cpuSeen ? Math.min(100, cpu) : null,
        memUsedBytes: memUsedSeen ? memUsed : null,
        memTotalBytes: memTotal > 0 ? memTotal : null,
        memPercent,
        containerCount: count,
    };
}

const agents = computed<AgentCard[]>(() => {
    // Endpoints: local instance first, then agents
    const endpoints = [ "", ...Object.keys(store.agentList).filter((e) => e) ];
    const seen = new Set<string>();

    return endpoints.map((endpoint) : AgentCard => {
        if (seen.has(endpoint)) {
            return null as unknown as AgentCard;
        }
        seen.add(endpoint);

        const online = store.agentStatusList[endpoint] !== "offline";
        const agentName = endpoint ? (store.agentList[endpoint]?.name || "") : "";
        const host = endpoint ? endpointHost(endpoint) : localHost();
        const port = endpoint ? endpoint.substring(endpoint.lastIndexOf(":") + 1) : "5001";
        const label = endpointDisplayName(endpoint);

        const statsKey = promStatsKeyFor(endpoint);
        const stats = statsKey ? store.promStats[statsKey] : null;

        // Docker stats fallback when this host has no Prometheus node_exporter data
        const docker = aggregateDockerStats(store.dockerStats[endpoint] || {});

        const cpuPercent = stats?.cpuBusyPercent ?? docker.cpuPercent;
        const memPercent = (stats && stats.memTotalBytes && stats.memUsedBytes !== null) ?
            (stats.memUsedBytes / stats.memTotalBytes) * 100 :
            docker.memPercent;
        const diskPercent = (stats && stats.diskTotalBytes && stats.diskUsedBytes !== null) ?
            (stats.diskUsedBytes / stats.diskTotalBytes) * 100 : null;

        const cpuDetail = stats ?
            `${fmtNum(cpuPercent)}% busy · load ${fmtNum(stats.load1)}/${fmtNum(stats.load5)} · ${fmtNum(stats.cpuCores)} cores` :
            (cpuPercent !== null ?
                `${fmtNum(cpuPercent)}% busy · ${docker.containerCount} container${docker.containerCount === 1 ? "" : "s"} · via docker stats` :
                "");
        const memDetail = (stats && stats.memTotalBytes !== null && stats.memUsedBytes !== null) ?
            `${fmtNum(memPercent)}% · ${fmtBytes(stats.memUsedBytes)} of ${fmtBytes(stats.memTotalBytes)}` :
            (memPercent !== null ?
                `${fmtNum(memPercent)}% · ${fmtBytes(docker.memUsedBytes)} used${docker.memTotalBytes ? " of " + fmtBytes(docker.memTotalBytes) : ""} · via docker stats` :
                "");
        const diskDetail = (stats && stats.diskTotalBytes !== null && stats.diskUsedBytes !== null) ?
            `${fmtNum(diskPercent)}% · ${fmtBytes(stats.diskUsedBytes)} of ${fmtBytes(stats.diskTotalBytes)} · ${fmtIO(stats.ioBytesPerSec)} i/o` :
            "";

        const statusText = statusMessage(online, cpuPercent, memPercent, diskPercent);

        return {
            key: endpoint,
            host,
            label,
            subtitle: (agentName ? agentName + " " : "") + "· :" + port,
            online,
            statusText,
            uptime: formatUptime(stats?.uptimeSeconds ?? null),
            stats,
            cpuPercent,
            cpuDetail,
            memPercent,
            memDetail,
            diskPercent,
            diskDetail,
        };
    }).filter((a) => a !== null);
});

const anyStats = computed(() => Object.keys(store.promStats).length > 0);

function localHost() : string {
    // Prefer a matching Prometheus host, otherwise use the hostname in the address bar
    for (const ip of store.selfHosts) {
        if (store.promStats[ip]) {
            return ip;
        }
    }
    return location.hostname || "This instance";
}

function statusMessage(online : boolean, cpu : number | null, mem : number | null, disk : number | null) : string {
    if (!online) {
        return "Offline.";
    }
    if (cpu === null && mem === null && disk === null) {
        return "Running.";
    }
    const busy = (cpu !== null && cpu > 60) || (mem !== null && mem > 75) || (disk !== null && disk > 80);
    const heavy = (cpu !== null && cpu > 85) || (mem !== null && mem > 90);
    if (heavy) {
        return "Running — heavily loaded.";
    }
    if (busy) {
        return "Running — slightly busy.";
    }
    return "Running — everything looks fine.";
}

function barClass(percent : number | null) : string {
    if (percent === null) {
        return "";
    }
    if (percent >= 85) {
        return "bar-danger";
    }
    if (percent >= 65) {
        return "bar-warning";
    }
    return "bar-ok";
}

function fmtNum(n : number | null) : string {
    if (n === null || n === undefined || isNaN(n)) {
        return "0";
    }
    return n.toFixed(n < 10 ? 1 : 0);
}

function fmtBytes(bytes : number | null) : string {
    if (bytes === null || bytes === undefined || isNaN(bytes)) {
        return "—";
    }
    const gb = bytes / (1024 * 1024 * 1024);
    if (gb >= 1) {
        return gb.toFixed(1) + " GB";
    }
    const mb = bytes / (1024 * 1024);
    return mb.toFixed(0) + " MB";
}

function fmtIO(bytesPerSec : number | null) : string {
    if (bytesPerSec === null || bytesPerSec === undefined || isNaN(bytesPerSec)) {
        return "0.00 MB/s";
    }
    return (bytesPerSec / (1024 * 1024)).toFixed(2) + " MB/s";
}

function formatUptime(seconds : number | null) : string {
    if (seconds === null || seconds === undefined || isNaN(seconds)) {
        return "";
    }
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    if (days > 0) {
        return days + "d " + hours + "h";
    }
    const minutes = Math.floor((seconds % 3600) / 60);
    return hours + "h " + minutes + "m";
}

function toggleStatusFilter(key : string) {
    store.ui.statusFilter = (store.ui.statusFilter === key) ? "all" : key;
}

function editPromURL() {
    promURLInput.value = store.prometheusURL;
    editingProm.value = true;
}

async function savePromURL() {
    const url = promURLInput.value.trim();
    savingProm.value = true;
    promError.value = "";
    emit("setPrometheusURL", url, (res : Res) => {
        savingProm.value = false;
        toastRes(res, "Prometheus URL saved");
        if (res.ok) {
            editingProm.value = false;
            emit("getPromStats", (statsRes : Res) => {
                if (statsRes.ok) {
                    store.promStats = (statsRes.stats as Record<string, HostStats>) || {};
                    store.prometheusURL = (statsRes.prometheusURL as string) || "";
                    store.selfHosts = (statsRes.selfHosts as string[]) || [];
                }
            });
        }
    });
}
</script>

<style scoped>
.page-title {
    margin: 0 0 6px;
    font-size: 34px;
    font-weight: 800;
    letter-spacing: -0.03em;
    line-height: 1.15;
}

.tile-icon {
    margin-right: 4px;
}

.summary-row {
    margin-bottom: 22px;
}

.slop-stat-card {
    cursor: pointer;
    transition: transform 0.25s ease, box-shadow 0.25s ease, border-color 0.2s ease;
}

.slop-stat-card:hover {
    transform: translateY(-3px);
    box-shadow: 0 0 26px rgba(139, 92, 246, 0.28);
}

.slop-stat-card.active {
    border-color: rgba(168, 85, 247, 0.5);
    box-shadow: 0 0 22px rgba(168, 85, 247, 0.3);
}

.summary-value {
    font-size: 30px;
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 1.2;
}

.summary-label {
    font-size: 12px;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    margin-top: 2px;
}

.slop-stat-delta {
    margin-top: 10px;
}

.value-bad {
    color: var(--danger);
}

.alerts-column {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-bottom: 22px;
    max-width: 720px;
}

.agents-overview {
    padding: 18px 20px;
}

.agents-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
    flex-wrap: wrap;
}

.agents-title {
    font-size: 18px;
    font-weight: 700;
    display: flex;
    align-items: center;
    gap: 8px;
}

.beta-pill {
    font-size: 10px;
    text-transform: none;
}

.agents-sub {
    font-size: 13px;
}

.agents-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(420px, 1fr));
    gap: 14px;
}

.agent-card {
    transition: transform 0.25s ease, box-shadow 0.25s ease;
}

.agent-card:hover {
    transform: translateY(-2px);
    box-shadow: 0 0 24px rgba(139, 92, 246, 0.2);
}

.agent-card-header {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin-bottom: 12px;
    flex-wrap: wrap;
}

.agent-name {
    font-weight: 700;
    font-size: 15px;
}

.agent-sub {
    font-size: 12px;
    margin-top: 1px;
}

.agent-status {
    font-size: 13px;
}

.uptime-pill,
.agents-grid .slop-badge {
    white-space: nowrap;
}

.stat-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 4px;
}

.stat-label {
    width: 62px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
    flex-shrink: 0;
}

.stat-bar-track {
    flex: 1;
    height: 6px;
    background: var(--bg-input);
    border-radius: 999px;
    overflow: hidden;
}

.stat-bar {
    height: 100%;
    border-radius: 999px;
    transition: width 0.4s ease;
}

.bar-ok {
    background: var(--success);
}

.bar-warning {
    background: var(--warning);
}

.bar-danger {
    background: var(--danger);
}

.stat-value {
    width: 44px;
    text-align: right;
    font-size: 13px;
    font-weight: 600;
    flex-shrink: 0;
}

.stat-detail {
    font-size: 11px;
    margin: 0 0 10px 72px;
}

.stat-detail:last-child {
    margin-bottom: 0;
}

.prom-setup {
    padding: 8px 0;
}

.prom-setup-row {
    display: flex;
    gap: 8px;
    max-width: 520px;
}

.prom-alert {
    align-items: flex-start;
}

.prom-edit-row {
    display: flex;
    gap: 8px;
    margin-top: 10px;
    max-width: 520px;
}
</style>
