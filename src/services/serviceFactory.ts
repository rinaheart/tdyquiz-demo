import { getBrowserStorage, type KeyValueStorage } from '../utils/persistence';
import type { IAuthService } from './interfaces/authService';
import type { IDataService } from './interfaces/dataService';
import { MockAuthService } from './mock/mockAuthService';
import { MockDataService } from './mock/mockDataService';
import { MockDemoStore } from './mock/mockStore';

export interface ServiceContainer {
  mode: 'mock';
  authService: IAuthService;
  dataService: IDataService;
}

export function createServices(options?: {
  storage?: KeyValueStorage;
  rng?: () => number;
}): ServiceContainer {
  const storage = options?.storage ?? getBrowserStorage();
  const store = new MockDemoStore(storage);
  const authService = new MockAuthService(store);
  const dataService = new MockDataService(store, authService, options?.rng);

  return {
    mode: 'mock',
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
