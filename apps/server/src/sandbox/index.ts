import type { SandboxMode } from '@atoms-demo/shared';
import { DockerSandboxProvider } from './docker-provider.js';
import { BrowserSandboxProvider, type SandboxProvider } from './provider.js';

export {
  getProdResourceLimits,
  getSandboxPolicyLimits,
  getSandboxResourceLimits,
  sandboxConfig,
} from './config.js';
export type { SandboxEndpoint, SandboxExecResult, SandboxProvider } from './provider.js';

class SandboxManager {
  readonly browserProvider = new BrowserSandboxProvider();
  readonly dockerProvider = new DockerSandboxProvider();

  async init(): Promise<void> {
    await this.browserProvider.init();
    await this.dockerProvider.init();
  }

  getProvider(mode: SandboxMode): SandboxProvider {
    return mode === 'container' ? this.dockerProvider : this.browserProvider;
  }

  async isContainerSandboxAvailable(): Promise<boolean> {
    return this.dockerProvider.isAvailable();
  }
}

export const sandboxManager = new SandboxManager();
