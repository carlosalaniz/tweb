import type {PatchContract} from '@/plugins/sdk/contracts';

export const ASSISTANT_CONTRACTS: PatchContract[] = [{
  // whose account is open, compared with the one the companion is connected to
  file: 'src/lib/rootScope.ts',
  className: 'RootScope',
  fields: ['myId']
}];
