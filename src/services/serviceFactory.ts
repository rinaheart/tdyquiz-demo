import { getBrowserStorage, type KeyValueStorage } from '../utils/persistence';
import type { IAuthService } from './interfaces/authService';
import type { IDataService } from './interfaces/dataService';
import { MockAuthService } from './mock/mockAuthService';
import { MockDataService } from './mock/mockDataService';
import { MockDemoStore } from './mock/mockStore';
import type { ApiClient } from './production/apiClient';
import { ApiDataService } from './production/apiDataService';
import {
  FirebaseAuthService,
  type FirebaseAuthAdapter,
} from './production/firebaseAuthService';

export type AppRuntimeMode = 'demo' | 'production';

export interface ServiceContainer {
  mode: AppRuntimeMode;
  isDemoMode: boolean;
  authService: IAuthService;
  dataService: IDataService;
}

export function resolveAppRuntimeMode(explicitMode?: string): AppRuntimeMode {
  const candidate =
    explicitMode ??
    (typeof import.meta !== 'undefined' &&
    typeof (import.meta as { env?: Record<string, unknown> }).env !== 'undefined'
      ? String(
          (import.meta as { env?: Record<string, unknown> }).env
            ?.VITE_APP_MODE ?? ''
        )
      : '') ??
    '';

  const normalized = candidate.trim().toLowerCase();
  if (normalized === 'production' || normalized === 'production-app') {
    return 'production';
  }
  return 'demo';
}

export function createServices(options?: {
  mode?: AppRuntimeMode;
  storage?: KeyValueStorage;
  rng?: () => number;
  firebaseAdapter?: FirebaseAuthAdapter;
  apiClient?: ApiClient;
}): ServiceContainer {
  const mode = resolveAppRuntimeMode(options?.mode);

  if (mode === 'production') {
    const authService = new FirebaseAuthService({
      adapter: options?.firebaseAdapter,
      apiClient: options?.apiClient,
    });
    const dataService = new ApiDataService(
      options?.apiClient ?? authService.getApiClient()
    );

    return {
      mode: 'production',
      isDemoMode: false,
      authService,
      dataService,
    };
  }

  const storage = options?.storage ?? getBrowserStorage();
  const store = new MockDemoStore(storage);
  const authService = new MockAuthService(store);
  const dataService = new MockDataService(store, authService, options?.rng);

  return {
    mode: 'demo',
    isDemoMode: true,
    authService,
    dataService,
  };
}

let singletonContainer: ServiceContainer | null = null;

export function getServices(): ServiceContainer {
  if (!singletonContainer) {
    singletonContainer = createServices();
  }
  return singletonContainer;
}
