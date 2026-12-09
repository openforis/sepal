"""Summarize scanner results and keep the last complete result for each target."""
from collections import Counter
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
    production_findings = {}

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
        if name == 'production-current':
            production_findings = findings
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

    priority = sorted((issue for issue, severity in production_findings.items() if severity in PRIORITY),
        key=lambda issue: (-PRIORITY[production_findings[issue]], not groups[issue]['fixed'], issue))
    lines += ['', f'New critical production findings compared with the last complete scan: {len(critical)}',
        'Critical and high findings in current production']
    lines.extend(finding_line(issue, groups[issue]) for issue in priority[:PREVIEW_LIMIT])
    if not priority:
        lines.append('None reported')
    if len(priority) > PREVIEW_LIMIT:
        lines.append(f'{len(priority) - PREVIEW_LIMIT} more in findings.txt.gz')
    lines += ['', 'Full grouped findings and candidate comparisons: findings.txt.gz',
        'Scan coverage and raw output paths: report.json']
    with gzip.open(output / 'findings.txt.gz', 'wt', encoding='utf-8') as detail:
        detail.writelines(line + '\n' for line in finding_details(report, groups, affected))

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


def finding_line(issue, group):
    advisory, package, version = issue
    severity = ', '.join(sorted(group['severity']))
    fixed = ', '.join(sorted(group['fixed'])) or 'not supplied by scanners'
    return f'{advisory} {package} {version} [{severity}] | fixed: {fixed}'


def finding_details(report, groups, affected):
    for issue, group in groups.items():
        yield finding_line(issue, group)
        for name, locations in group['locations'].items():
            target = report['targets'][name]
            yield f'  {name} [{identity(target)}] | ' + ', '.join(path for _, path in sorted(locations))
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
