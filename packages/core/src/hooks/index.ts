import { queryOptions } from '@tanstack/react-query';
import type { Wb2Client } from '../api/index.js';

export const wb2Keys = {
  all: ['wb2'] as const,
  health: () => [...wb2Keys.all, 'health'] as const,
};

export function healthQueryOptions(client: Wb2Client) {
  return queryOptions({
    queryKey: wb2Keys.health(),
    queryFn: ({ signal }) => client.getHealth({ signal }),
    staleTime: 30_000,
    retry: 1,
  });
}
