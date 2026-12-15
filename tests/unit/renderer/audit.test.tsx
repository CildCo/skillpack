// @vitest-environment jsdom
import type {
  AuditInstalledResult,
  ContentAttention,
  ContentConfidence,
  ContentFinding,
  ContentProfile,
  InstalledOverview,
  InstalledPackage,
  InstalledSkill,
} from '@shared/ipc';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { Audit } from '../../../src/renderer/src/pages/Audit';
import { renderWithI18n } from './render';

function finding(
  ruleId: string,
  attention: ContentAttention,
  confidence: ContentConfidence = 'medium',
): ContentFinding {
  return {
    ruleId,
    category: 'execution',
    attention,
    confidence,
    file: 'scripts/run.sh',
    line: 2,
    snippet: `snippet ${ruleId}`,
    scope: 'script',
  };
}

function profile(
  findings: ContentFinding[],
  level: 'docs' | 'scripts' | 'hooks' = 'scripts',
): ContentProfile {
  const summary = { review: 0, notice: 0, info: 0 };
  for (const item of findings) summary[item.attention] += 1;
  return {
    level,
    capabilities: {
      scripts: level === 'scripts' ? 1 : 0,
      hooks: level === 'hooks' ? 1 : 0,
      network: false,
      subprocess: false,
      env: false,
      writes: false,
      credentialPaths: false,
    },
    findings,
    summary,
    scannedAt: 'x',
    scannerVersion: 1,
  };
}

function skill(name: string, content?: ContentProfile): InstalledSkill {
  return {
    name,
    sourcePath: `/src/${name}`,
    source: { kind: 'local', path: `/src/${name}` },
    hash: 'h',
    targets: ['claude'],
    installedAt: '2026-12-01T00:00:00.000Z',
    status: 'ok',
    ...(content ? { content } : {}),
  } as InstalledSkill;
}

function pkg(
  id: string,
  name: string,
  skills: InstalledSkill[],
): InstalledPackage {
  return {
    id,
    name,
    source: {},
    skills,
    totalSkills: skills.length,
    targets: ['claude'],
    status: 'ok',
    installedAt: '2026-12-01T00:00:00.000Z',
    indexed: true,
  };
}

function overview(
  packages: InstalledPackage[] = [
    pkg('pkg-one', 'Package One', [skill('demo')]),
  ],
  localSkills: InstalledSkill[] = [],
): InstalledOverview {
  return { packages, localSkills };
}

function result(
  name: string,
  content: ContentProfile | null,
  error?: string,
): AuditInstalledResult {
  return {
    name,
    sourcePathUsed: `/src/${name}`,
    kind: 'source',
    content,
    ...(error ? { error } : {}),
  };
}

function mockApi(overrides: Record<string, unknown> = {}) {
  window.skillpack = {
    listPackages: vi.fn().mockResolvedValue(overview()),
    auditInstalled: vi.fn().mockResolvedValue(result('demo', profile([]))),
    revealFile: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as never;
}

function renderAudit(entry = '/audit') {
  return renderWithI18n(
    <MemoryRouter initialEntries={[entry]}>
      <Audit />
    </MemoryRouter>,
    'en',
  );
}

describe('Audit', () => {
  it('seeds results from the install record and replaces them with a live check', async () => {
    mockApi({
      listPackages: vi
        .fn()
        .mockResolvedValue(
          overview([
            pkg('pkg-one', 'Package One', [
              skill('demo', profile([finding('exec-pipe-shell', 'review')])),
            ]),
          ]),
        ),
    });
    renderAudit();
    expect(
      await screen.findByText('Downloads and runs through a shell'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Recorded at install').length).toBeGreaterThan(
      0,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Recheck package' }));
    expect((await screen.findAllByText('This check')).length).toBeGreaterThan(
      0,
    );
    expect(
      screen.queryByText('Downloads and runs through a shell'),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText('No results').length).toBeGreaterThan(0);
  });

  it('shows packages as top-level rows and expands their skills', async () => {
    mockApi({
      listPackages: vi
        .fn()
        .mockResolvedValue(
          overview([
            pkg('pkg-one', 'Package One', [
              skill('alpha', profile([finding('exec-pipe-shell', 'review')])),
              skill('beta', profile([finding('recursive-delete', 'notice')])),
            ]),
            pkg('pkg-two', 'Package Two', [skill('gamma')]),
          ]),
        ),
    });
    renderAudit();
    expect(await screen.findByText('Package One')).toBeInTheDocument();
    expect(screen.getByText('Package Two')).toBeInTheDocument();
    expect(screen.getByText('alpha')).toBeInTheDocument();
    expect(screen.getByText('beta')).toBeInTheDocument();
    expect(screen.getByText('gamma')).toBeInTheDocument();
    expect(
      screen.getByText('Downloads and runs through a shell'),
    ).toBeInTheDocument();
    expect(screen.getByText('Includes a recursive delete')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Collapse Package One' }),
    );
    expect(screen.queryByText('alpha')).not.toBeInTheDocument();
    expect(screen.getByText('gamma')).toBeInTheDocument();
  });

  it('runs checks with concurrency two and stops scheduling after cancel', async () => {
    const pending: Array<(value: AuditInstalledResult) => void> = [];
    const auditInstalled = vi.fn().mockImplementation(
      () =>
        new Promise<AuditInstalledResult>((resolve) => {
          pending.push(resolve);
        }),
    );
    mockApi({
      listPackages: vi
        .fn()
        .mockResolvedValue(
          overview([
            pkg('pkg-one', 'Bundle', [skill('a'), skill('b'), skill('c')]),
          ]),
        ),
      auditInstalled,
    });
    renderAudit();
    await screen.findByText('Bundle');
    fireEvent.click(screen.getByRole('button', { name: 'Check all' }));
    await waitFor(() => expect(auditInstalled).toHaveBeenCalledTimes(2));

    pending[0](result('a', profile([])));
    await waitFor(() => expect(auditInstalled).toHaveBeenCalledTimes(3));

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    pending[1](result('b', profile([])));
    pending[2](result('c', profile([])));
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Cancel' }),
      ).not.toBeInTheDocument(),
    );
    expect(auditInstalled).toHaveBeenCalledTimes(3);
  });

  it('filters by attention and search across package skills', async () => {
    mockApi({
      listPackages: vi
        .fn()
        .mockResolvedValue(
          overview([
            pkg('pkg-one', 'Package One', [
              skill(
                'demo',
                profile([
                  finding('exec-pipe-shell', 'review'),
                  finding('recursive-delete', 'notice'),
                ]),
              ),
            ]),
          ]),
        ),
    });
    renderAudit();
    await screen.findByText('Downloads and runs through a shell');

    fireEvent.change(screen.getByLabelText('Attention'), {
      target: { value: 'review' },
    });
    expect(
      screen.queryByText('Includes a recursive delete'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('Downloads and runs through a shell'),
    ).toBeInTheDocument();

    fireEvent.change(
      screen.getByPlaceholderText('Search packages, skills, rules, files'),
      {
        target: { value: 'nothing' },
      },
    );
    expect(screen.getByText('No matching results')).toBeInTheDocument();
  });

  it('groups by file and reveals the finding file', async () => {
    mockApi({
      listPackages: vi
        .fn()
        .mockResolvedValue(
          overview([
            pkg('pkg-one', 'Package One', [
              skill('demo', profile([finding('exec-pipe-shell', 'review')])),
            ]),
          ]),
        ),
      revealFile: vi.fn().mockResolvedValue(undefined),
    });
    renderAudit();
    await screen.findByText('Downloads and runs through a shell');

    fireEvent.change(screen.getByLabelText('Group by'), {
      target: { value: 'file' },
    });
    expect(screen.getByText('scripts/run.sh')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show file' }));
    await waitFor(() =>
      expect(window.skillpack.revealFile).toHaveBeenCalledWith({
        name: 'demo',
        file: 'scripts/run.sh',
      }),
    );
  });

  it('applies the attention query parameter', async () => {
    mockApi({
      listPackages: vi
        .fn()
        .mockResolvedValue(
          overview([
            pkg('pkg-one', 'Package One', [
              skill(
                'demo',
                profile([
                  finding('exec-pipe-shell', 'review'),
                  finding('recursive-delete', 'notice'),
                ]),
              ),
            ]),
          ]),
        ),
    });
    renderAudit('/audit?attention=review');
    await screen.findByText('Downloads and runs through a shell');
    expect(
      screen.queryByText('Includes a recursive delete'),
    ).not.toBeInTheDocument();
  });

  it('starts checking all skills for the all query parameter', async () => {
    const auditInstalled = vi
      .fn()
      .mockImplementation(({ name }: { name: string }) =>
        Promise.resolve(result(name, profile([]))),
      );
    mockApi({
      listPackages: vi
        .fn()
        .mockResolvedValue(
          overview([pkg('pkg-one', 'Bundle', [skill('a'), skill('b')])]),
        ),
      auditInstalled,
    });
    renderAudit('/audit?all=1');
    await waitFor(() => expect(auditInstalled).toHaveBeenCalledTimes(2));
  });

  it('shows local skills as standalone rows', async () => {
    mockApi({
      listPackages: vi
        .fn()
        .mockResolvedValue(
          overview(
            [],
            [
              skill(
                'local-one',
                profile([finding('exec-pipe-shell', 'review')]),
              ),
            ],
          ),
        ),
    });
    renderAudit();
    expect(await screen.findByText('local-one')).toBeInTheDocument();
    expect(
      screen.getByText('Downloads and runs through a shell'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Check again' }),
    ).toBeInTheDocument();
  });

  it('shows a retry state when the list fails', async () => {
    const listPackages = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(overview());
    mockApi({ listPackages });
    renderAudit();
    expect(
      await screen.findByText('Could not load this page.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('demo')).toBeInTheDocument();
    expect(listPackages).toHaveBeenCalledTimes(2);
  });

  it('does not label a failed check as live', async () => {
    mockApi({
      listPackages: vi.fn().mockResolvedValue(overview()),
      auditInstalled: vi
        .fn()
        .mockResolvedValue(result('demo', null, 'source unavailable')),
    });
    renderAudit('/audit?all=1');
    expect((await screen.findAllByText('Check failed')).length).toBeGreaterThan(
      0,
    );
    expect(screen.queryByText('This check')).not.toBeInTheDocument();
  });

  it('rechecks a single skill inside its package', async () => {
    const auditInstalled = vi
      .fn()
      .mockResolvedValue(result('alpha', profile([])));
    mockApi({
      listPackages: vi
        .fn()
        .mockResolvedValue(
          overview([
            pkg('pkg-one', 'Package One', [
              skill('alpha', profile([finding('exec-pipe-shell', 'review')])),
              skill('beta'),
            ]),
          ]),
        ),
      auditInstalled,
    });
    renderAudit();
    await screen.findByText('Downloads and runs through a shell');
    fireEvent.click(screen.getAllByRole('button', { name: 'Check again' })[0]);
    await waitFor(() =>
      expect(auditInstalled).toHaveBeenCalledWith({ name: 'alpha' }),
    );
    expect(
      screen.queryByText('Downloads and runs through a shell'),
    ).not.toBeInTheDocument();
  });
});
