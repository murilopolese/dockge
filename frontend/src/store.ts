import { reactive } from "vue";
import { io, Socket } from "socket.io-client";
import jwtDecode from "jwt-decode";
import { AgentSocket } from "../../common/agent-socket";

/**
 * Slopstrap runtime (loaded via frontend/public/slopstrap.js)
 */
declare global {
    interface Window {
        Slopstrap?: {
            version: string;
            init(): void;
            setLevel(level : number) : number;
            getLevel() : number;
            sparkleBurst(x : number, y : number, count ?: number) : void;
            slopify(target : string | HTMLElement, options ?: object) : void;
            unslopify(target : string | HTMLElement) : void;
        };
    }
}

export interface ToastItem {
    id: number;
    type: "success" | "error" | "info";
    msg: string;
}

export interface StackSimple {
    name: string;
    status: number;
    isManagedByDockge: boolean;
    composeFileName: string;
    endpoint: string;
    tags?: string[];
}

export interface StackFull extends StackSimple {
    composeYAML: string;
    composeENV: string;
    primaryHostname: string;
}

export type Res = {
    ok?: boolean;
    msg?: string;
    msgi18n?: boolean;
    token?: string;
    tokenRequired?: boolean;
    [key: string]: unknown;
};

export interface ServiceStatus {
    status: string;
    name: string;
    image?: string;
    ports?: string[];
}

export type ServiceStatusList = Record<string, ServiceStatus[]>;

/**
 * Host statistics from a Prometheus server (node_exporter metrics)
 */
export interface HostStats {
    instance: string;
    cpuBusyPercent: number | null;
    cpuCores: number | null;
    load1: number | null;
    load5: number | null;
    load15: number | null;
    memTotalBytes: number | null;
    memUsedBytes: number | null;
    diskTotalBytes: number | null;
    diskUsedBytes: number | null;
    ioBytesPerSec: number | null;
    uptimeSeconds: number | null;
}

export interface ComposeProject {
    name: string;
    services: number;
}

/**
 * One container row from `docker stats --format json --no-stream`
 */
export interface DockerStatItem {
    Name?: string;
    CPUPerc?: string;
    MemUsage?: string;
    MemPerc?: string;
    NetIO?: string;
    BlockIO?: string;
}

const agentSocket = new AgentSocket();
let socket : Socket | null = null;
let terminalMap : Map<string, WritableTerminal> = new Map();
let toastID = 0;

/**
 * Minimal terminal interface used for streaming (xterm instances and the log panel shim both fit)
 */
export interface WritableTerminal {
    write(data : string | Uint8Array) : void;
}

export const store = reactive({
    connected: false,
    loggedIn: false,

    // True once the first auth attempt (token login / auto login / no token) has settled
    authReady: false,
    needSetup: false,
    username: null as string | null,
    remember: localStorage.getItem("remember") !== "0",
    info: {} as Record<string, unknown>,
    stackList: {} as Record<string, StackSimple>,
    allAgentStackList: {} as Record<string, { stackList: Record<string, StackSimple> }>,
    agentList: {} as Record<string, Record<string, string>>,
    agentStatusList: {} as Record<string, string>,
    toasts: [] as ToastItem[],

    // Shared UI state for the sidebar and the dashboard
    ui: {
        search: "",
        statusFilter: "all",
        viewMode: "tree",
        collapsed: {} as Record<string, boolean>,
    },

    // Compose project service counts per endpoint, keyed by stack name
    composeProjects: {} as Record<string, Record<string, ComposeProject>>,

    // docker stats per endpoint, keyed by container name
    dockerStats: {} as Record<string, Record<string, DockerStatItem>>,

    // Prometheus host statistics, keyed by host IP/hostname
    promStats: {} as Record<string, HostStats>,
    prometheusURL: "",
    selfHosts: [] as string[],
    promStatsError: "",
});

/**
 * Convert an i18n key like "authIncorrectCreds" into readable text
 * @param msg i18n key or plain message
 * @returns Readable message
 */
function prettyKey(msg : string) : string {
    const words = msg.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[_\s]+/).filter(Boolean);
    if (words.length === 0) {
        return msg;
    }
    return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

/**
 * The storage currently in use, matching the original frontend token storage
 * @returns Current storage
 */
export function storage() : Storage {
    return store.remember ? localStorage : sessionStorage;
}

/**
 * Show a toast from a standard socket response
 * @param res Socket response
 * @param fallbackMsg Message used when res.msg is missing
 */
export function toastRes(res : Res, fallbackMsg? : string) {
    const type = res.ok ? "success" : "error";
    const msg = res.msg ?
        (res.msgi18n ? prettyKey(res.msg) : res.msg) :
        (fallbackMsg || (res.ok ? "Success" : "An error occurred"));
    pushToast(type, msg);
}

/**
 * Push a toast to the notification list
 * @param type Toast type
 * @param msg Toast message
 */
export function pushToast(type : ToastItem["type"], msg : string) {
    toastID++;
    const id = toastID;
    store.toasts.push({
        id,
        type,
        msg,
    });
    const timeout = type === "error" ? 8000 : 4000;
    setTimeout(() => {
        const index = store.toasts.findIndex((t) => t.id === id);
        if (index >= 0) {
            store.toasts.splice(index, 1);
        }
    }, timeout);
}

export function toastError(msg : string) {
    pushToast("error", msg);
}

export function toastSuccess(msg : string) {
    pushToast("success", msg);
}

/**
 * Extract the username from the stored JWT
 * @returns Username or null
 */
export function getUsername() : string | null {
    const token = storage().getItem("token");
    if (token && token !== "autoLogin") {
        try {
            const payload = jwtDecode<{ username?: string }>(token);
            return payload.username || null;
        } catch (e) {
            return null;
        }
    }
    return null;
}

/**
 * Initialize the socket.io connection and all event bindings
 */
export function initSocket() {
    if (socket) {
        return;
    }

    // In development the Vite dev server runs on another port, connect directly to the backend
    const url = import.meta.env.DEV ?
        location.protocol + "//" + location.hostname + ":5001" :
        location.protocol + "//" + location.host;

    socket = io(url);

    // Events wrapped in the "agent" envelope
    socket.on("agent", (eventName : unknown, ...args : unknown[]) => {
        agentSocket.call(eventName as string, ...args);
    });

    socket.on("connect", () => {
        store.connected = true;
        store.agentStatusList[""] = "online";

        const token = storage().getItem("token");
        if (token) {
            if (token === "autoLogin") {
                // Timeout if the server does not confirm auto login
                setTimeout(() => {
                    if (!store.loggedIn) {
                        storage().removeItem("token");
                        store.authReady = true;
                    }
                }, 5000);
            } else {
                loginByToken(token);
            }
        } else {
            store.authReady = true;
        }
    });

    socket.on("disconnect", () => {
        store.connected = false;
        store.agentStatusList[""] = "offline";
    });

    socket.on("connect_error", () => {
        store.connected = false;
    });

    socket.on("info", (info : Record<string, unknown>) => {
        store.info = info;
    });

    socket.on("setup", () => {
        store.needSetup = true;
    });

    socket.on("autoLogin", () => {
        storage().setItem("token", "autoLogin");
        store.loggedIn = true;
        store.authReady = true;
    });

    socket.on("refresh", () => {
        location.reload();
    });

    socket.on("stackStatusList", (res : Res) => {
        if (res.ok && res.stackStatusList) {
            const statusList = res.stackStatusList as Record<string, number>;
            for (const stackName in statusList) {
                const stack = store.stackList[stackName];
                if (stack) {
                    stack.status = statusList[stackName];
                }
            }
        }
    });

    socket.on("agentStatus", (res : Res) => {
        const endpoint = res.endpoint as string;
        store.agentStatusList[endpoint] = res.status as string;
        if (res.msg) {
            toastError(res.msg);
        }
    });

    socket.on("agentList", (res : Res) => {
        if (res.ok && res.agentList) {
            store.agentList = res.agentList as Record<string, Record<string, string>>;
        }
    });

    // Agent events

    agentSocket.on("stackList", (...args : unknown[]) => {
        const res = args[0] as Res;
        if (res.ok && res.stackList) {
            if (!res.endpoint) {
                store.stackList = res.stackList as Record<string, StackSimple>;
            } else {
                const endpoint = res.endpoint as string;
                if (!store.allAgentStackList[endpoint]) {
                    store.allAgentStackList[endpoint] = {
                        stackList: {},
                    };
                }
                store.allAgentStackList[endpoint].stackList = res.stackList as Record<string, StackSimple>;
            }
        }
    });

    agentSocket.on("terminalWrite", (...args : unknown[]) => {
        const terminalName = args[0] as string;
        const terminal = terminalMap.get(terminalName);
        if (terminal) {
            terminal.write(args[1] as string);
        }
    });
}

/**
 * Emit a socket.io event directly
 * @param event Event name
 * @param args Event arguments
 */
export function emit(event : string, ...args : unknown[]) {
    socket?.emit(event, ...args);
}

/**
 * Emit an event through the "agent" envelope
 * @param endpoint Target endpoint ("" = this instance)
 * @param eventName Agent event name
 * @param args Event arguments
 */
export function emitAgent(endpoint : string, eventName : string, ...args : unknown[]) {
    socket?.emit("agent", endpoint, eventName, ...args);
}

/**
 * Login with username, password and optional 2FA token
 * @param username Username
 * @param password Password
 * @param token Two-factor token (empty if not used)
 * @param callback Optional callback with the raw response
 */
export function login(username : string, password : string, token : string, callback? : (res : Res) => void) {
    socket?.emit("login", {
        username,
        password,
        token,
    }, (res : Res) => {
        if (res.ok) {
            storage().setItem("token", res.token as string);
            store.loggedIn = true;
            store.authReady = true;
            store.username = getUsername();
        }
        callback?.(res);
    });
}

/**
 * Login with a previously stored JWT
 * @param token JWT
 */
function loginByToken(token : string) {
    socket?.emit("loginByToken", token, (res : Res) => {
        if (!res.ok) {
            logout(false);
        } else {
            store.loggedIn = true;
            store.username = getUsername();
        }
        store.authReady = true;
    });
}

/**
 * Logout the current session
 * @param notify Emit the logout event to the server
 */
export function logout(notify = true) {
    if (notify) {
        socket?.emit("logout", () => { });
    }
    storage().removeItem("token");
    store.loggedIn = false;
    store.username = null;
    store.authReady = true;
}

/**
 * Register a terminal instance so terminalWrite events can find it
 * @param terminalName Terminal name
 * @param terminal Terminal instance or a minimal write shim (used by the log panel)
 */
export function bindTerminal(terminalName : string, terminal : WritableTerminal) {
    terminalMap.set(terminalName, terminal);
}

/**
 * Unregister a terminal instance
 * @param terminalName Terminal name
 */
export function unbindTerminal(terminalName : string) {
    terminalMap.delete(terminalName);
}

/**
 * Combined stack list of all endpoints, keyed by "name_endpoint"
 * @returns All stacks from this instance and every agent
 */
export function getCompleteStackList() : Record<string, StackSimple> {
    const list : Record<string, StackSimple> = {};

    for (const stackName in store.stackList) {
        list[stackName + "_"] = store.stackList[stackName];
    }

    for (const endpoint in store.allAgentStackList) {
        const instance = store.allAgentStackList[endpoint];
        for (const stackName in instance.stackList) {
            list[stackName + "_" + endpoint] = instance.stackList[stackName];
        }
    }

    return list;
}

/**
 * Display name of an endpoint based on the agent list
 * @param endpoint Endpoint or "" for the local instance
 * @returns Display name or the endpoint itself
 */
export function endpointDisplayName(endpoint : string) : string {
    if (!endpoint) {
        return store.agentList[""]?.name || "";
    }
    const agent = store.agentList[endpoint];
    if (agent && agent.name) {
        return agent.name;
    }
    return endpoint;
}

/**
 * Extract the host part (IP or hostname) of an endpoint like "10.8.0.3:5001"
 * @param endpoint Endpoint or "" for the local instance
 * @returns Host without port
 */
export function endpointHost(endpoint : string) : string {
    if (!endpoint) {
        return "";
    }
    const idx = endpoint.lastIndexOf(":");
    if (idx > 0 && /^\d+$/.test(endpoint.substring(idx + 1))) {
        return endpoint.substring(0, idx);
    }
    return endpoint;
}

/**
 * Resolve the Prometheus stats key for an endpoint.
 * Remote endpoints match by host IP; the local instance matches against the server's own IPs.
 * @param endpoint Endpoint or "" for the local instance
 * @returns Stats key or null when no match
 */
export function promStatsKeyFor(endpoint : string) : string | null {
    if (endpoint) {
        const host = endpointHost(endpoint);
        return store.promStats[host] ? host : null;
    }
    for (const host of store.selfHosts) {
        if (store.promStats[host]) {
            return host;
        }
    }
    // Fall back to the hostname the UI is accessed through
    const host = location.hostname;
    return store.promStats[host] ? host : null;
}

/**
 * Fetch host statistics from the Prometheus server (main socket event)
 */
export function requestPromStats() {
    emit("getPromStats", (res : Res) => {
        if (res.ok) {
            store.promStats = (res.stats as Record<string, HostStats>) || {};
            store.prometheusURL = (res.prometheusURL as string) || "";
            store.selfHosts = (res.selfHosts as string[]) || [];
            store.promStatsError = "";
        } else {
            store.promStatsError = res.msg || "Failed to fetch Prometheus stats";
        }
    });
}

/**
 * Fetch compose projects (with service counts) from a single endpoint
 * @param endpoint Endpoint or "" for the local instance
 */
export function requestComposeProjects(endpoint : string) {
    emitAgent(endpoint, "composeProjectList", (res : Res) => {
        if (res.ok && res.projects) {
            const map : Record<string, ComposeProject> = {};
            for (const project of res.projects as ComposeProject[]) {
                map[project.name] = project;
            }
            store.composeProjects[endpoint] = map;
        }
    });
}

/**
 * Fetch docker stats (per-container CPU/memory) from a single endpoint
 * @param endpoint Endpoint or "" for the local instance
 */
export function requestDockerStats(endpoint : string) {
    emitAgent(endpoint, "dockerStats", (res : Res) => {
        if (res.ok && res.dockerStats) {
            store.dockerStats[endpoint] = res.dockerStats as Record<string, DockerStatItem>;
        }
    });
}

/**
 * Fetch compose projects and docker stats from the local instance and all agents
 */
export function requestAllComposeProjects() {
    requestComposeProjects("");
    requestDockerStats("");
    for (const endpoint of Object.keys(store.agentList)) {
        if (endpoint) {
            requestComposeProjects(endpoint);
            requestDockerStats(endpoint);
        }
    }
}

let pollTimer : ReturnType<typeof setInterval> | null = null;

/**
 * Start polling Prometheus stats and compose project lists
 */
export function startPolling() {
    if (pollTimer) {
        return;
    }
    requestPromStats();
    requestAllComposeProjects();
    pollTimer = setInterval(() => {
        requestPromStats();
        requestAllComposeProjects();
    }, 15 * 1000);
}

/**
 * Stop the polling timer
 */
export function stopPolling() {
    if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
}
