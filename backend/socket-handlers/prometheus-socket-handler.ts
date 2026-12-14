import { SocketHandler } from "../socket-handler.js";
import { DockgeServer } from "../dockge-server";
import { callbackError, callbackResult, checkLogin, DockgeSocket, ValidationError } from "../util-server";
import { Settings } from "../settings";
import { log } from "../log";
import * as os from "node:os";

interface PromSeries {
    metric : Record<string, string>;
    value : [ number, string ];
}

interface PromQueryResult {
    status : string;
    data : {
        result : PromSeries[];
    };
}

/**
 * Statistics of a single host, extracted from Prometheus node_exporter metrics
 */
interface HostStats {
    instance : string;
    cpuBusyPercent : number | null;
    cpuCores : number | null;
    load1 : number | null;
    load5 : number | null;
    load15 : number | null;
    memTotalBytes : number | null;
    memUsedBytes : number | null;
    diskTotalBytes : number | null;
    diskUsedBytes : number | null;
    ioBytesPerSec : number | null;
    uptimeSeconds : number | null;
}

const QUERY_TIMEOUT_MS = 10 * 1000;

/**
 * Socket handler for fetching host statistics from a Prometheus server
 */
export class PrometheusSocketHandler extends SocketHandler {

    create(socket : DockgeSocket, server : DockgeServer) {

        // Get host statistics from Prometheus (instant queries, node_exporter metrics)
        socket.on("getPromStats", async (callback) => {
            try {
                checkLogin(socket);

                const prometheusURL = await this.getPrometheusURL();
                if (!prometheusURL) {
                    callbackResult({
                        ok: true,
                        prometheusURL: "",
                        stats: {},
                        selfHosts: selfHostIPs(),
                    }, callback);
                    return;
                }

                const stats = await this.queryPromStats(prometheusURL);

                callbackResult({
                    ok: true,
                    prometheusURL,
                    stats,
                    selfHosts: selfHostIPs(),
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // Get the currently configured Prometheus URL
        socket.on("getPrometheusURL", async (callback) => {
            try {
                checkLogin(socket);
                callbackResult({
                    ok: true,
                    prometheusURL: await this.getPrometheusURL(),
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });

        // Set the Prometheus URL (stored in the settings table)
        socket.on("setPrometheusURL", async (url : unknown, callback) => {
            try {
                checkLogin(socket);

                if (typeof(url) !== "string") {
                    throw new ValidationError("URL must be a string");
                }

                const urlStr = url.trim();

                if (urlStr && !/^https?:\/\//.test(urlStr)) {
                    throw new ValidationError("URL must start with http:// or https://");
                }

                await Settings.set("prometheusURL", urlStr);

                callbackResult({
                    ok: true,
                    msg: "Saved",
                }, callback);
            } catch (e) {
                callbackError(e, callback);
            }
        });
    }

    /**
     * Get the Prometheus URL from the settings, falling back to the environment variable
     * @returns URL or empty string when not configured
     */
    async getPrometheusURL() : Promise<string> {
        try {
            const url = await Settings.get("prometheusURL");
            if (typeof(url) === "string" && url) {
                return url;
            }
        } catch (e) {
            // Setting may not exist yet
        }
        const envURL = process.env.DOCKGE_PROMETHEUS_URL || "";
        return envURL.trim();
    }

    /**
     * Run all node_exporter instant queries against the Prometheus HTTP API and combine them per host
     * @param prometheusURL Base URL of the Prometheus server
     * @returns Stats keyed by host (IP or hostname without port)
     */
    async queryPromStats(prometheusURL : string) : Promise<Record<string, HostStats>> {
        const queries : Record<string, string> = {
            cpuBusy: "100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode=\"idle\"}[5m])))",
            cpuCores: "count by (instance) (node_cpu_seconds_total{mode=\"idle\"})",
            load: "node_load1",
            load5: "node_load5",
            load15: "node_load15",
            memTotal: "node_memory_MemTotal_bytes",
            memAvailable: "node_memory_MemAvailable_bytes",
            diskTotal: "sum by (instance) (node_filesystem_size_bytes{mountpoint=\"/\",fstype!=\"tmpfs\"})",
            diskAvail: "sum by (instance) (node_filesystem_avail_bytes{mountpoint=\"/\",fstype!=\"tmpfs\"})",
            io: "sum by (instance) (rate(node_disk_read_bytes_total[5m]) + rate(node_disk_written_bytes_total[5m]))",
            uptime: "node_time_seconds - node_boot_time_seconds",
        };

        const results : Record<string, Record<string, string>> = {};

        const names = Object.keys(queries);
        const promises = names.map(async (name) : Promise<void> => {
            try {
                const url = prometheusURL.replace(/\/+$/, "") + "/api/v1/query?query=" + encodeURIComponent(queries[name]);
                const res = await fetch(url, {
                    signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
                    headers: {
                        "Accept": "application/json",
                    },
                });

                if (!res.ok) {
                    log.warn("prometheus", `Query ${name} failed: HTTP ${res.status}`);
                    return;
                }

                const body = await res.json() as PromQueryResult;
                const map : Record<string, string> = {};
                for (const series of body.data?.result ?? []) {
                    const instance = series.metric.instance || "";
                    if (!instance) {
                        continue;
                    }
                    map[instance] = series.value[1];
                }
                results[name] = map;
            } catch (e) {
                if (e instanceof Error) {
                    log.warn("prometheus", `Query ${name} failed: ${e.message}`);
                }
            }
        });

        await Promise.all(promises);

        // Combine all metrics per host (instance label without port)
        const stats : Record<string, HostStats> = {};

        const get = (name : string, instance : string) : string | undefined => results[name]?.[instance];

        for (const name of names) {
            const instanceMap = results[name] || {};
            for (const instance of Object.keys(instanceMap)) {
                const host = hostFromInstance(instance);
                if (!stats[host]) {
                    stats[host] = {
                        instance,
                        cpuBusyPercent: null,
                        cpuCores: null,
                        load1: null,
                        load5: null,
                        load15: null,
                        memTotalBytes: null,
                        memUsedBytes: null,
                        diskTotalBytes: null,
                        diskUsedBytes: null,
                        ioBytesPerSec: null,
                        uptimeSeconds: null,
                    };
                }
            }
        }

        for (const host of Object.keys(stats)) {
            // Find the raw instance label for this host (any metric map that has it)
            let rawInstance = "";
            for (const name of names) {
                const instanceMap = results[name] || {};
                for (const instance of Object.keys(instanceMap)) {
                    if (hostFromInstance(instance) === host) {
                        rawInstance = instance;
                        break;
                    }
                }
                if (rawInstance) {
                    break;
                }
            }

            const num = (name : string) : number | null => {
                const v = get(name, rawInstance);
                if (v === undefined || v === null || v === "" || v === "NaN") {
                    return null;
                }
                const n = parseFloat(v);
                return isNaN(n) ? null : n;
            };

            const memTotal = num("memTotal");
            const memAvailable = num("memAvailable");
            const diskTotal = num("diskTotal");
            const diskAvail = num("diskAvail");

            stats[host] = {
                instance: rawInstance,
                cpuBusyPercent: num("cpuBusy"),
                cpuCores: num("cpuCores"),
                load1: num("load"),
                load5: num("load5"),
                load15: num("load15"),
                memTotalBytes: memTotal,
                memUsedBytes: (memTotal !== null && memAvailable !== null) ? Math.max(0, memTotal - memAvailable) : null,
                diskTotalBytes: diskTotal,
                diskUsedBytes: (diskTotal !== null && diskAvail !== null) ? Math.max(0, diskTotal - diskAvail) : null,
                ioBytesPerSec: num("io"),
                uptimeSeconds: num("uptime"),
            };
        }

        return stats;
    }
}

/**
 * Extract the host part (IP or hostname) from a Prometheus instance label like "10.8.0.3:9100"
 * @param instance Instance label
 * @returns Host without port
 */
function hostFromInstance(instance : string) : string {
    // IPv6 in brackets or host:port
    const lastColon = instance.lastIndexOf(":");
    if (lastColon > -1 && !instance.includes("]")) {
        const host = instance.substring(0, lastColon);
        // Only strip when the suffix looks like a port
        if (/^\d+$/.test(instance.substring(lastColon + 1))) {
            return host;
        }
    }
    return instance;
}

/**
 * Non-loopback IPv4 addresses of this machine, used to match the local instance to Prometheus hosts
 * @returns List of local IPs
 */
function selfHostIPs() : string[] {
    const ips : string[] = [];
    try {
        const interfaces = os.networkInterfaces();
        for (const name of Object.keys(interfaces)) {
            for (const net of interfaces[name] ?? []) {
                if (net.family === "IPv4" && !net.internal) {
                    ips.push(net.address);
                }
            }
        }
    } catch (e) {
        // Ignore
    }
    return ips;
}
