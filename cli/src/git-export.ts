import { execFileSync } from 'node:child_process';

const files = ['data/archive.sql', 'data/archive.csv'];
const message = 'Atualizar export do Acervo';

export function pushExport(repo: string, remote: string, branch: string) {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  if (git('symbolic-ref', '--short', 'HEAD') !== branch) {
    throw new Error('A branch local precisa corresponder a git_branch.');
  }
  git('check-ref-format', '--branch', branch);
  git('remote', 'get-url', '--push', remote);
  const ref = `refs/heads/${branch}`;
  git('fetch', '--no-tags', '--', remote, ref);
  const upstream = git('rev-parse', 'FETCH_HEAD');
  git('merge-base', '--is-ancestor', upstream, 'HEAD');
  for (const commit of git('rev-list', `${upstream}..HEAD`).split('\n').filter(Boolean)) {
    const paths = git('diff-tree', '--root', '--no-commit-id', '--name-only', '-r', commit).split('\n');
    if (git('show', '-s', '--format=%s', commit) !== message || paths.some(path => !files.includes(path))) {
      throw new Error('A branch contém commits locais fora do export. Sincronize-os antes de publicar.');
    }
  }
  git('add', '--', ...files);
  if (git('diff', '--cached', '--name-only', '--', ...files)) {
    git('commit', '--only', '-m', message, '--', ...files);
  }
  git('push', '--', remote, `HEAD:${ref}`);
}
