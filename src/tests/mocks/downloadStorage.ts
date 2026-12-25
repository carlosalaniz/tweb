// DownloadStorage pulls in appManagersManager (all 55+ managers); tests using this stub replace cacheStorage instead.
vi.mock('@lib/files/downloadStorage', () => ({default: class {}}));
