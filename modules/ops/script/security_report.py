"""Summarize scanner results and keep the last complete result for each target."""
import json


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


def identity(target):
    if build := target.get('build'):
        identity = f"build {build} at {target['commit']}"
        if deployed := target.get('deployed_at'):
            identity += f' deployed {deployed}'
        return identity
    return target.get('commit') or target.get('series') or 'unresolved'


def describe(transitions, name, target, total):
    count = f'{total} distinct findings'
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

    for name, target in report['targets'].items():
        findings = {}
        for finding, kind, location in observations(report, target):
            finding_key = key(finding)
            severity = finding['severity']
            if severity == 'CRITICAL' or finding_key not in findings:
                findings[finding_key] = severity
            group = groups.setdefault(finding_key, {'severity': set(), 'fixed': set(), 'locations': {}})
            group['severity'].add(severity)
            if finding['fixed']:
                group['fixed'].add(finding['fixed'])
            group['locations'].setdefault(name, set()).add((kind, location))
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

        line = describe(transitions, name, target, len(findings))
        print(line, flush=True)
        lines.extend([line, *(f'  {error}' for error in target['errors'])])

    lines += ['', 'New critical production findings', *(critical or ['None seen against a complete baseline']),
        'Incomplete targets', *(incomplete or ['None']), '', 'Findings by advisory, package and installed version']
    for issue, group in groups.items():
        advisory, package, version = issue
        severity = ', '.join(sorted(group['severity']))
        fixed = ', '.join(sorted(group['fixed'])) or 'not supplied by scanners'
        lines.append(f'{advisory} {package} {version} [{severity}] | fixed: {fixed}')
        for name, locations in group['locations'].items():
            target = report['targets'][name]
            lines.append(f'  {name} [{identity(target)}] | ' + ', '.join(path for _, path in sorted(locations)))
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
                lines.append(f'    {candidate} | {status}')
            if 'lockfile' in kinds:
                lines.append(f'    {candidate} | lockfile clearance not evaluated')

    report['new_critical_production'] = critical
    report['incomplete_targets'] = incomplete
    (output / 'summary.txt').write_text('\n'.join(lines) + '\n')
    (output / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
    pending = baseline_path.with_suffix('.tmp')
    pending.write_text(json.dumps(baseline) + '\n')
    pending.replace(baseline_path)
    print('New critical production findings: ' + (' | '.join(critical) if critical else 'none against a baseline'))
    print('Incomplete scans: ' + (', '.join(incomplete) if incomplete else 'none'), flush=True)
    return int(bool(incomplete))
