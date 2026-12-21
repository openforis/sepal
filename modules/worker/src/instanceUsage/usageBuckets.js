// Usage buckets — the histogram layout the hourly rollup stores and the fitting calculation reads.
//
// A histogram has edges.length + 1 slots: slot i counts the minutes whose value is above
// edges[i - 1] and at most edges[i], and the last slot counts everything above the last edge.
// Counts add up exactly across hours, sessions and users, so any percentile can be read later at
// bucket precision. The core and GiB edges follow the catalog's sizes, with steps no coarser than
// ×1.5 so that the fitting headroom does not jump a whole instance type.

export const CORES_EDGES = [0.1, 0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128]
export const RAM_EDGES_GIB = [0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024, 1536, 2048]
export const GPU_EDGES = [0, 5, 25, 50, 75, 100]

// A minute counts as active when any of these is reached.
export const ACTIVE_CORES = 0.1
export const ACTIVE_NET_BYTES_PER_S = 51200
export const ACTIVE_GPU_PCT = 5

export const bucketIndex = (value, edges) =>
    edges.filter(edge => value > edge).length

// skipFirst leaves the first slot out of the count, which is how the cores need is read over the
// minutes in which something was running.
export const percentileEdge = (hist, edges, p, {skipFirst = false} = {}) => {
    const from = skipFirst ? 1 : 0
    const counted = hist.slice(from)
    const total = counted.reduce((sum, count) => sum + count, 0)
    if (!total) {
        return null
    }
    const rank = Math.ceil(p * total)
    let seen = 0
    for (let i = 0; i < counted.length; i++) {
        seen += counted[i]
        if (seen >= rank) {
            return edges[Math.min(from + i, edges.length - 1)]
        }
    }
    return edges.at(-1)
}

export const addHistograms = (a, b) => {
    if (!a) {
        return b
    }
    if (!b) {
        return a
    }
    return a.map((count, i) => count + b[i])
}
