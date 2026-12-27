import type { AppRouter } from '@atoms-demo/server';
import { createTRPCClient, httpBatchLink } from '@trpc/client';
import { getOwnerTokenHeaders } from './owner-token';

export const trpc = createTRPCClient<AppRouter>({
  links: [
    httpBatchLink({
      url: '/trpc',
      headers() {
        return getOwnerTokenHeaders();
      },
    }),
  ],
});
