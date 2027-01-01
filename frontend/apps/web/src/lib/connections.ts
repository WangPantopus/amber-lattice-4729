import { getAllConnections } from '@pantopus/api/endpoints/relationships';
import { queryKeys } from '@/lib/query-keys';

/** All of the person's connections, one read shared by the Connections page and every picker. */
export const connectionsQuery = () => ({
  queryKey: queryKeys.connections(),
  queryFn: () => getAllConnections(),
  staleTime: 30_000,
});
