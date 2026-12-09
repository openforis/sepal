"""Summarize scanner results and keep the last complete result for each target."""
from collections import Counter, defaultdict
import gzip
import json


PREVIEW_LIMIT = 20
ERROR_LIMIT = 3
PRIORITY = {'HIGH': 1, 'CRITICAL': 2}


def key(finding):
    return tuple(finding[field] for field in ('id', 'package', 'installed'))


def observations(report, target):
    for image in target['images']:
        if 'error' in image:
            continue
        if digest := image.get('digest'):
            for finding in report['image_scans'][digest].get('findings', []):
                yield finding, 'image', f"{image['image']}:{image['tag']}"
    audits = report['lockfile_scans'].get(target.get('commit'), {}) if target.get('locks') else {}
    for lock, scan in audits.get('lockfiles', {}).items():
        for finding in scan.get('findings', []):
            yield finding, 'lockfile', lock
    if 'build' not in target:
        for evidence in target.get('lockfile_fallbacks', {}).values():
            for finding in report['image_scans'][evidence['digest']]['app_launcher_shared']['findings']:
                yield finding, 'image', f"{evidence['image']}:{evidence['tag']} (shared packages)"


def identity(target):
    if build := target.get('build'):
        identity = f"build {build} at {target['commit']}"
        if deployed := target.get('deployed_at'):
            identity += f' deployed {deployed}'
        return identity
    return target.get('commit') or target.get('series') or 'unresolved'


def describe(transitions, name, target, findings):
    counts = Counter(findings.values())
    count = f'{len(findings)} distinct findings, {counts["CRITICAL"]} critical, {counts["HIGH"]} high'
    if target['errors']:
        return f'{name} [{identity(target)}] INCOMPLETE ({count}, {len(target["errors"])} coverage errors)'
    comparison = transitions[name]
    if comparison['baseline']:
        return f'{name} [{identity(target)}] COMPLETE ({count}, baseline)'
    return (f'{name} [{identity(target)}] COMPLETE ({count}, {comparison["new"]} new, '
        f'{comparison["resolved"]} no longer reported vs {comparison["previous"]["checked_at"]})')


def write_report(report, output, state):
    baseline_path = state / 'last-complete.json'
    baseline = json.loads(baseline_path.read_text()) if baseline_path.exists() else {}
    transitions = report['comparisons'] = {}
    groups, affected, lines, incomplete = {}, {}, [], []
    critical = []
    production_locations = {}

    for name, target in report['targets'].items():
        findings = {}
        for finding, kind, location in observations(report, target):
            finding_key = key(finding)
            severity = finding['severity']
            if finding_key not in findings or PRIORITY.get(severity, 0) > PRIORITY.get(findings[finding_key], 0):
                findings[finding_key] = severity
            group = groups.setdefault(finding_key, {'severity': set(), 'fixed': set(), 'locations': {}})
            group['severity'].add(severity)
            if finding['fixed']:
                group['fixed'].add(finding['fixed'])
            group['locations'].setdefault(name, set()).add((kind, location))
            if name == 'production-current':
                production_locations.setdefault(finding_key, set()).add((location, severity, finding['fixed'], finding.get('layer')))
        affected[name] = {finding[:2] for finding in findings}
        previous = baseline.get(name)
        previous_keys = {tuple(issue): severity for issue, severity in (previous or {}).get('findings', [])}
        if target['errors']:
            incomplete.append(name)
        else:
            transitions[name] = {'baseline': previous is None,
                'previous': {k: v for k, v in previous.items() if k != 'findings'} if previous else None,
                'new': len(findings.keys() - previous_keys) if previous else 0,
                'resolved': len(previous_keys.keys() - findings) if previous else 0}
            baseline[name] = {'checked_at': report['finished_at'], 'release': identity(target),
                'findings': sorted(findings.items())}
        if name == 'production-current' and previous is not None:
            for issue, severity in sorted(findings.items()):
                if severity == 'CRITICAL' and previous_keys.get(issue) != 'CRITICAL':
                    critical.append(f'{name} {issue[0]} {issue[1]} {issue[2]}' +
                        (' (partial scan)' if target['errors'] else ''))

        target_lines = [describe(transitions, name, target, findings)]
        errors = target['errors']
        target_lines.extend('  ' + error.split('\n', 1)[0] for error in errors[:ERROR_LIMIT])
        if len(errors) > ERROR_LIMIT:
            target_lines.append(f'  {len(errors) - ERROR_LIMIT} more coverage errors in report.json')
        for evidence in target.get('lockfile_fallbacks', {}).values():
            target_lines.append(f"  App-launcher shared dependencies covered by image {evidence['image']}:{evidence['tag']} "
                f"({evidence['package_count']} packages). Findings in findings.txt.gz and {evidence['artifact']}")
        print('\n'.join(target_lines), flush=True)
        lines.extend(target_lines)

    shared, layer_counts = shared_production_layers(production_locations)
    if layer_counts:
        lines += ['', 'Critical and high findings on shared image layers in current production']
        ranked = sorted(layer_counts, key=lambda group: (-layer_counts[group][2], -layer_counts[group][1], group))
        for group in ranked[:PREVIEW_LIMIT]:
            counts = layer_counts[group]
            lines.append(f'{group} | {counts[2]} critical, {counts[1]} high')
        if len(ranked) > PREVIEW_LIMIT:
            lines.append(f'{len(ranked) - PREVIEW_LIMIT} more image groups in findings.txt.gz')

    packages = report['production_packages'] = group_production_packages(production_locations)
    package_heading = 'Packages with critical or high findings in current production'
    if 'production-current' in incomplete:
        package_heading += ' (partial scan)'
    lines += ['', f'New critical production findings compared with the last complete scan: {len(critical)}', package_heading]
    for package in packages[:PREVIEW_LIMIT]:
        advisory_ids = list(dict.fromkeys(advisory['id'] for advisory in package['advisories']))
        preview = ', '.join(advisory_ids[:3]) + (' and more' if len(advisory_ids) > 3 else '')
        layer = f" | layer {package['layer'].removeprefix('sha256:')[:12]}" if package['layer'] else ''
        lines.append(f'{package_line(package)}{layer} | {preview}')
    if not packages:
        lines.append('None reported')
    if len(packages) > PREVIEW_LIMIT:
        lines.append(f'{len(packages) - PREVIEW_LIMIT} more package groups in findings.txt.gz')
    lines += ['', 'All production package groups, individual advisories and candidate comparisons: findings.txt.gz',
        'Production package data, scan coverage and raw output paths: report.json']
    with gzip.open(output / 'findings.txt.gz', 'wt', encoding='utf-8') as detail:
        detail.write(package_heading + '\n')
        for package in packages:
            detail.write(package_line(package) + '\n')
            if package['layer']:
                detail.write(f"  Image layer: {package['layer']}\n")
        detail.write('\nIndividual advisories across scanned targets\n')
        detail.writelines(line + '\n' for line in finding_details(report, groups, affected, shared, production_locations))

    report['new_critical_production'] = critical
    report['incomplete_targets'] = incomplete
    for scan in report['image_scans'].values():
        summarize_scan(scan)
        if shared := scan.get('app_launcher_shared'):
            summarize_scan(shared)
    for audit in report['lockfile_scans'].values():
        for scan in audit.get('lockfiles', {}).values():
            summarize_scan(scan)
    (output / 'summary.txt').write_text('\n'.join(lines) + '\n')
    (output / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
    pending = baseline_path.with_suffix('.tmp')
    pending.write_text(json.dumps(baseline) + '\n')
    pending.replace(baseline_path)
    print('New critical production findings: ' + (' | '.join(critical[:PREVIEW_LIMIT]) if critical else 'none against a baseline'))
    if len(critical) > PREVIEW_LIMIT:
        print(f'{len(critical) - PREVIEW_LIMIT} more in report.json')
    print('Incomplete scans: ' + (', '.join(incomplete) if incomplete else 'none'), flush=True)
    return int(bool(incomplete))


def shared_production_layers(production_locations):
    shared = {}
    totals = defaultdict(Counter)
    for issue, locations in production_locations.items():
        layers = defaultdict(set)
        for location, severity, _, layer in locations:
            if layer:
                layers[layer].add((location, PRIORITY.get(severity, 0)))
        groups = {}
        for sources in layers.values():
            images = {location for location, _ in sources}
            rank = max(priority for _, priority in sources)
            if len(images) > 1 and rank:
                group = ' + '.join(sorted(images))
                groups[group] = max(groups.get(group, 0), rank)
        for group, rank in groups.items():
            totals[group][rank] += 1
        if groups:
            shared[issue] = sorted(groups)
    return shared, totals


def group_production_packages(production_locations):
    groups = defaultdict(lambda: defaultdict(set))
    for (advisory, package, installed), locations in production_locations.items():
        for location, severity, fixed, layer in locations:
            if severity in PRIORITY:
                groups[package, installed, layer, '' if layer else location][advisory, severity, fixed].add(location)

    packages = []
    for (package, installed, layer, _), observations in groups.items():
        severities = {}
        advisories = []
        for (advisory, severity, fixed), locations in sorted(observations.items(),
                key=lambda item: (-PRIORITY[item[0][1]], item[0][0], item[0][2])):
            severities.setdefault(advisory, severity)
            advisories.append({'id': advisory, 'severity': severity, 'fixed': fixed, 'locations': sorted(locations)})
        counts = Counter(severities.values())
        packages.append({'package': package, 'installed': installed, 'layer': layer,
            'critical': counts['CRITICAL'], 'high': counts['HIGH'], 'advisories': advisories})

    def priority(package):
        severity = 'CRITICAL' if package['critical'] else 'HIGH'
        has_fix = any(advisory['fixed'] for advisory in package['advisories'] if advisory['severity'] == severity)
        return (-PRIORITY[severity], not has_fix, -package['critical'], -package['high'],
            package['package'], package['installed'], package['layer'] or '', package['advisories'][0]['locations'])

    return sorted(packages, key=priority)


def package_line(package):
    fixes = defaultdict(lambda: defaultdict(set))
    for advisory in package['advisories']:
        for location in advisory['locations']:
            fixes[location][advisory['severity']].add(advisory['fixed'])
    mixed_severity = package['critical'] and any('HIGH' in levels for levels in fixes.values())
    affected = []
    for location, levels in sorted(fixes.items()):
        statuses = []
        for severity in sorted(levels, key=PRIORITY.get, reverse=True):
            versions = levels[severity]
            supplied = sorted({version for value in versions - {''} for version in value.split(', ')})
            status = 'reported fix ' + ', '.join(supplied) if supplied else 'fix version unavailable'
            if supplied and '' in versions:
                status += ', some unavailable'
            statuses.append(f'{severity.lower()}: {status}' if mixed_severity else status)
        affected.append(f"{location} ({' / '.join(statuses)})")
    return ' | '.join([f"{package['package']} {package['installed']}",
        f"{package['critical']} critical, {package['high']} high", *affected])


def finding_line(issue, group):
    advisory, package, version = issue
    severity = ', '.join(sorted(group['severity']))
    fixed = ', '.join(sorted(group['fixed'])) or 'not supplied by scanners'
    return f'{advisory} {package} {version} [{severity}] | fixed: {fixed}'


def finding_details(report, groups, affected, shared, production_locations):
    for issue, group in groups.items():
        yield finding_line(issue, group)
        for name, locations in group['locations'].items():
            target = report['targets'][name]
            yield f'  {name} [{identity(target)}] | ' + ', '.join(path for _, path in sorted(locations))
            if name == 'production-current':
                for location, severity, fixed, layer in sorted(production_locations[issue],
                        key=lambda observation: (*observation[:3], observation[3] or '')):
                    yield f'    {location} [{severity}] | ' + (f'reported fix {fixed}' if fixed else 'fix version unavailable') + (
                        f' | image layer {layer}' if layer else '')
                for images in shared.get(issue, []):
                    yield f'    Shared image layer: {images}'
            if name not in ('production-current', 'production-previous', 'test-current', 'test-previous'):
                continue
            candidate = name.split('-')[0] + '-candidate'
            kinds = {kind for kind, _ in locations}
            if 'image' in kinds:
                if report['targets'][candidate]['errors']:
                    status = 'incomplete (clearance unknown)'
                elif issue[:2] in affected[candidate]:
                    status = 'advisory still reported'
                else:
                    status = 'clears this image finding'
                yield f'    {candidate} | {status}'
            if 'lockfile' in kinds:
                yield f'    {candidate} | lockfile clearance not evaluated'


def summarize_scan(scan):
    if 'findings' in scan:
        scan['finding_count'] = len(scan.pop('findings'))
