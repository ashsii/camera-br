const query = `query AccountUsage($account: string!, $today: string!, $since: string!, $now: string!) {
  viewer {
    accounts(filter: {accountTag: $account}) {
      workersInvocationsAdaptive(limit: 1, filter: {datetime_geq: $today, datetime_leq: $now}) {
        sum { requests }
      }
      durableObjectsStorageGroups(limit: 1, orderBy: [datetimeHour_DESC], filter: {datetime_geq: $since, datetime_leq: $now}) {
        dimensions { datetimeHour }
        max { storedBytes }
      }
    }
  }
}`

export async function loadCloudflareUsage(env, now) {
  const timestamp = new Date(now).toISOString()
  const response = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + env.CF_ANALYTICS_TOKEN,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query,
      variables: {
        account: env.CF_ANALYTICS_ACCOUNT_ID,
        today: timestamp.slice(0, 10) + 'T00:00:00.000Z',
        since: new Date(now - 86_400_000).toISOString(),
        now: timestamp,
      },
    }),
    signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok) throw Error('Cloudflare request failed.')
  const result = await response.json()
  const account = result.data?.viewer?.accounts?.[0]
  if (result.errors?.length || !account) throw Error('Cloudflare analytics unavailable.')
  const storage = account.durableObjectsStorageGroups[0]
  return {
    requests: account.workersInvocationsAdaptive[0]?.sum.requests ?? 0,
    storedBytes: storage?.max.storedBytes ?? null,
    storageHour: storage?.dimensions.datetimeHour ?? null,
    fetchedAt: timestamp,
  }
}
