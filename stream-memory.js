/* Shared, device-aware memory budget for streamed GTA III assets.
 * Small games (<= 200 MiB total assets) can opt into full-memory loading.
 * Larger games share one conservative LRU budget across archive chunks and LazyFS files.
 */
(() => {
    "use strict";

    const MiB = 1024 * 1024;
    const reportedGB = Number(navigator.deviceMemory);
    const deviceGB = Number.isFinite(reportedGB) && reportedGB > 0 ? reportedGB : 4;

    // 4 GB devices: 96 MiB; 8 GB: 160 MiB; 16 GB and above: 224 MiB.
    // Unknown device memory uses the conservative 4 GB fallback.
    const hybridBudget = Math.round(Math.max(96, Math.min(224, 32 + deviceGB * 16))) * MiB;
    const fullMemoryThreshold = 200 * MiB;

    let budget = hybridBudget;
    let used = 0;
    let basePackageBytes = 0;
    let mode = "hybrid";
    const entries = new Map();

    function remove(key) {
        const entry = entries.get(key);
        if (!entry) return false;
        entries.delete(key);
        used = Math.max(0, used - entry.bytes);
        return true;
    }

    function touch(key) {
        const entry = entries.get(key);
        if (!entry) return false;
        entries.delete(key);
        entries.set(key, entry);
        return true;
    }

    function trim() {
        let attempts = entries.size;
        while (used > budget && attempts > 0) {
            const first = entries.entries().next().value;
            if (!first) break;

            const [key, entry] = first;
            entries.delete(key);

            let evicted = false;
            try {
                evicted = entry.evict() !== false;
            } catch (error) {
                console.warn("[stream-memory] Eviction failed:", key, error);
            }

            if (evicted) {
                used = Math.max(0, used - entry.bytes);
            } else {
                // Active/open LazyFS files cannot be removed yet. Move them to
                // the newest end and try other cache entries instead.
                entries.set(key, entry);
                attempts--;
            }
        }
    }

    function set(key, bytes, evict) {
        const size = Math.max(0, Number(bytes) || 0);
        remove(key);
        if (!size) return;
        entries.set(key, {
            bytes: size,
            evict: typeof evict === "function" ? evict : () => true
        });
        used += size;
        trim();
    }

    function configure(totalAssetBytes) {
        const total = Number(totalAssetBytes) || 0;
        mode = total > 0 && total <= fullMemoryThreshold ? "full-memory" : "hybrid";

        if (mode === "full-memory") {
            // The total is capped by the 200 MiB full-memory threshold.
            // The caller will preload these assets so they do not churn.
            budget = Math.max(0, total - basePackageBytes);
        } else {
            budget = hybridBudget;
        }

        trim();
        return mode;
    }

    const api = {
        set,
        remove,
        touch,
        trim,
        configure,
        modeFor: bytes => {
            const total = Number(bytes) || 0;
            return total > 0 && total <= fullMemoryThreshold ? "full-memory" : "hybrid";
        },
        setBasePackageBytes: bytes => { basePackageBytes = Math.max(0, Number(bytes) || 0); },
        get basePackageBytes() { return basePackageBytes; },
        get budget() { return budget; },
        get budgetMiB() { return Math.round(budget / MiB); },
        get used() { return used; },
        get deviceGB() { return deviceGB; },
        get mode() { return mode; }
    };

    Object.defineProperty(window, "GTA3StreamMemory", {
        value: api,
        configurable: false,
        writable: false
    });

    console.info("[stream-memory] Device-aware shared cache budget:", api.budgetMiB + " MiB");
})();