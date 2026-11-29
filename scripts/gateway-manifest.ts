/** The description Claude desktop reads when it installs the extension. Kept apart from the build so a test can check it. */
export function gatewayManifest(version: string) {
  return {
  manifest_version: '0.3',
  name: 'controlwright-gateway',
  display_name: 'Controlwright Masking Gateway',
  version,
  description: 'Lets Claude read from a portfolio or CRM system while client names and numbers are replaced with tokens on this computer first.',
  long_description:
    'The gateway sits between Claude and a system your firm already uses. It only reads. Each answer is masked on this computer before Claude sees it: names, account numbers, Social Security numbers, emails, phone numbers, dates of birth and addresses become tokens such as [NAME_1] and [ACCOUNT_2], including the ones inside advisor notes. Claude works with the tokens. When a finished document is ready, the save tool puts the real values back and writes the file to a folder on this computer, and the real values are never returned to Claude. With no configuration file chosen, a built in sample system with made up clients runs so you can see how it works.',
  author: { name: 'Controlwright LLC' },
  license: 'UNLICENSED',
  keywords: ['privacy', 'masking', 'redaction', 'wealth management', 'RIA'],
  server: {
    type: 'node',
    entry_point: 'server/gateway.mjs',
    mcp_config: {
      command: 'node',
      args: ['${__dirname}/server/gateway.mjs'],
      env: {
        CW_GATEWAY_CONFIG: '${user_config.config_file}',
        CW_GATEWAY_TOKEN: '${user_config.api_token}',
        CW_GATEWAY_OUTPUT: '${user_config.output_dir}',
        CW_GATEWAY_PASSPHRASE: '${user_config.vault_passphrase}',
        CW_GATEWAY_CLIENTS: '${user_config.client_list_file}',
        CW_RULES_FILE: '${user_config.rules_file}',
        CW_RULES_PASSPHRASE: '${user_config.rules_passphrase}',
      },
    },
  },
  tools: [
    { name: 'save_restored_file', description: 'Writes a finished document to a folder on this computer with the real names and numbers put back. The real values are never returned to Claude.' },
    { name: 'masking_summary', description: 'Shows how many tokens of each type have been issued. Never shows real values.' },
  ],
  tools_generated: true,
  user_config: {
    config_file: { type: 'file', title: 'System configuration file', description: 'A JSON file that describes the read only system to connect. Leave empty to try the built in sample system with made up clients.', required: false },
    api_token: { type: 'string', title: 'System access token', description: 'The key the system gave your firm for read only access. It stays on this computer and is never shown to Claude.', sensitive: true, required: false },
    output_dir: { type: 'directory', title: 'Folder for finished documents', description: 'Documents saved with the real names and numbers are written here. The audit log is kept in a folder named audit inside it.', default: '${HOME}/Documents/Controlwright Gateway', required: false },
    vault_passphrase: { type: 'string', title: 'Passphrase for saved tokens', description: 'At least 12 characters. With it, tokens such as [NAME_1] keep meaning the same person after Claude restarts. Without it they start over each time.', sensitive: true, required: false },
    client_list_file: { type: 'file', title: 'Client list (optional)', description: 'A text file with one client or account number per line. Names on it are always found, even when they appear alone in a note.', required: false },
    rules_file: { type: 'file', title: 'Team rules file (optional)', description: 'An encrypted rules file made with Controlwright Redact.', required: false },
    rules_passphrase: { type: 'string', title: 'Team rules passphrase', description: 'Only needed with a team rules file.', sensitive: true, required: false },
  },
  compatibility: { platforms: ['darwin', 'win32', 'linux'], runtimes: { node: '>=20.0.0' } },
  privacy_policies: [],
};
}
