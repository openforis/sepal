const fs = require('node:fs')
const {createRequire} = require('node:module')

const [npm, reportPath, lockPath] = process.argv.slice(2)
const semver = createRequire(fs.realpathSync(npm))('semver')
const report = JSON.parse(fs.readFileSync(reportPath))
const {packages} = JSON.parse(fs.readFileSync(lockPath))

const findings = []
for (const [name, vulnerability] of Object.entries(report.vulnerabilities)) {
    for (const advisory of vulnerability.via) {
        // A string points to another package with the underlying advisory.
        if (typeof advisory === 'string') continue
        const id = advisory.url?.match(/\b(GHSA-[\w-]+|CVE-\d{4}-\d+)\b/i)?.[0] || `npm-${advisory.source}`
        const fix = vulnerability.fixAvailable
        for (const node of vulnerability.nodes) {
            const entry = packages[node]
            const version = (entry?.link ? packages[entry.resolved] : entry)?.version
            if (!semver.valid(version)) throw new Error(`Unknown installed version for ${node}`)
            if (semver.satisfies(version, advisory.range, {includePrerelease: true})) {
                findings.push({
                    id,
                    package: advisory.name || name,
                    installed: version,
                    fixed: fix?.name === name ? fix.version : '',
                    severity: advisory.severity.toUpperCase()
                })
            }
        }
    }
}
process.stdout.write(JSON.stringify(findings))
