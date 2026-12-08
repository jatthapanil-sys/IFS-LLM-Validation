
import { test, expect, request } from '@playwright/test';
import { cfg, authHeaders, assertLiveApiConfiguration } from '../../utils/config';

test('IFS API authentication validation', async () => {
  assertLiveApiConfiguration();
  const api = await request.newContext({
    baseURL: cfg.baseURL,
    extraHTTPHeaders: authHeaders,
    ignoreHTTPSErrors: cfg.ignoreHttpsErrors,
    timeout: 30000
  });

  try {
    const endpoint =
      '/fatupload/form-file-list/?page=1&page_size=10&type=self&verify=0&form_upload_type=Bulk_Upload&not_hr=True';

    console.log('Testing IFS authentication...');
    console.log('Server:', cfg.baseURL);
    console.log('Scheme:', cfg.authScheme);

    const response = await api.post(endpoint, {
      data: {}
    });

    const responseBody = await response.text();

    console.log('HTTP Status:', response.status());
    console.log('Response:', responseBody);

    expect(
      response.status(),
      'IFS API authentication should succeed'
    ).toBe(200);
  } finally {
    await api.dispose();
  }
});
