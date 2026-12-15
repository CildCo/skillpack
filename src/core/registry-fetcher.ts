export interface RepoMeta {
  stars: number;
  license: string;
  pushedAt: string;
}

export interface RegistryFetcher {
  resolveCommit(repo: string, ref: string): Promise<string>;
  repoMeta(repo: string): Promise<RepoMeta>;
  fetchArchive(repo: string, commit: string): Promise<string>;
  fetchSparseArchive?(
    repo: string,
    ref: string,
    commit?: string,
  ): Promise<string>;
}
