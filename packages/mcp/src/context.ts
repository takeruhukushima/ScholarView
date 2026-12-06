import { FileDraftStore } from "./article/drafts.js";
import { AuthManager } from "./auth/client.js";
import { KeyringSecretStore, type SecretStore } from "./auth/session-store.js";
import { WadachiService } from "./service.js";
import { defaultDataDir } from "./util/paths.js";
import { stderrLogger, type Logger } from "./util/log.js";

export type AppContext = {
  dataDir: string;
  auth: AuthManager;
  drafts: FileDraftStore;
  service: WadachiService;
  secrets: SecretStore;
  logger: Logger;
};

export function createAppContext(options: { env?: NodeJS.ProcessEnv; secrets?: SecretStore; logger?: Logger } = {}): AppContext {
  const env = options.env ?? process.env;
  const logger = options.logger ?? stderrLogger;
  const dataDir = defaultDataDir(env);
  const secrets = options.secrets ?? new KeyringSecretStore();
  const auth = new AuthManager({ dataDir, secrets, logger, env });
  const drafts = new FileDraftStore(dataDir);
  const service = new WadachiService({ auth, drafts, env });
  return { dataDir, auth, drafts, service, secrets, logger };
}
