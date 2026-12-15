// Hand-written definitions covering the SharePoint cases we have no real sample for yet.
// Extend with real (anonymised) definitions when there are any.
const sp = (operationId: string, parameters: Record<string, unknown>) => ({
  type: 'OpenApiConnection',
  inputs: { host: { apiId: '/providers/Microsoft.PowerApps/apis/shared_sharepointonline', connectionName: 'shared_sharepointonline', operationId }, parameters },
});

export const literalNewFormat = {
  definition: {
    triggers: {
      When_an_item_is_created: {
        type: 'OpenApiConnectionWebhook',
        inputs: { host: { apiId: '/providers/Microsoft.PowerApps/apis/shared_sharepointonline', connectionName: 'shared_sharepointonline', operationId: 'GetOnNewItems' }, parameters: { dataset: 'https://contoso.sharepoint.com/sites/HR-Onboarding', table: 'a1b2c3d4-0000-0000-0000-000000000001' } },
      },
    },
    actions: {
      Get_items: sp('GetItems', { dataset: 'https://contoso.sharepoint.com/sites/HR-Onboarding/', table: 'Tasks' }),
      Condition: {
        type: 'If',
        actions: { Create_file: sp('CreateFile', { dataset: 'https://contoso.sharepoint.com/sites/Archive', folderPath: '/Shared Documents' }) },
        else: { actions: { Switch: { type: 'Switch', cases: { A: { actions: { Update_item: sp('PatchItem', { dataset: 'https://contoso.sharepoint.com/teams/Finance', table: 'Invoices' }) } } } } } },
      },
      Apply_to_each: { type: 'Foreach', actions: { Send_HTTP: sp('HttpRequest', { dataset: 'https://contoso.sharepoint.com/sites/HR-Onboarding', 'parameters/method': 'GET' }) } },
    },
  },
};

export const oldApiConnectionFormat = {
  connectionReferences: { shared_sharepointonline: { id: '/providers/Microsoft.PowerApps/apis/shared_sharepointonline' } },
  definition: {
    triggers: { manual: { type: 'Request', kind: 'Button' } },
    actions: {
      Get_items: {
        type: 'ApiConnection',
        inputs: {
          host: { connection: { name: "@parameters('$connections')['shared_sharepointonline']['connectionId']" } },
          method: 'get',
          path: "/datasets/@{encodeURIComponent(encodeURIComponent('https://contoso.sharepoint.com/sites/Legacy'))}/tables/@{encodeURIComponent(encodeURIComponent('Orders'))}/items",
        },
      },
    },
  },
};

export const envVarAndVariable = {
  envVars: { dkb_SiteUrl: { defaultvalue: 'https://contoso.sharepoint.com/sites/Dev', value: 'https://contoso.sharepoint.com/sites/Projects' }, dkb_Missing: {} },
  definition: {
    triggers: { Recurrence: { type: 'Recurrence' } },
    actions: {
      Init_site: { type: 'InitializeVariable', inputs: { variables: [{ name: 'SiteUrl', type: 'string', value: 'https://contoso.sharepoint.com/sites/FromVariable' }] } },
      Site: { type: 'Compose', inputs: 'https://contoso.sharepoint.com/sites/FromCompose' },
      A: sp('GetItems', { dataset: "@parameters('dkb_SiteUrl')", table: 'Docs' }),
      B: sp('GetItems', { dataset: "@variables('SiteUrl')", table: 'Docs' }),
      C: sp('GetItems', { dataset: "@outputs('Site')", table: 'Docs' }),
      D: sp('GetItems', { dataset: "@parameters('dkb_Missing')" }),
      E: sp('GetItems', { dataset: "@triggerBody()?['site']" }),
    },
  },
};

export const httpAndOneDrive = {
  definition: {
    triggers: { manual: { type: 'Request', kind: 'Http' } },
    actions: {
      Http: { type: 'Http', inputs: { method: 'GET', uri: 'https://contoso.sharepoint.com/sites/Api/_api/web/lists' } },
      OneDrive: sp('GetFileContent', { dataset: 'https://contoso-my.sharepoint.com/personal/jan_contoso_com' }),
      OtherTenant: sp('GetItems', { dataset: 'https://fabrikam.sharepoint.com/sites/Partner', table: 'X' }),
    },
  },
};
