import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

describe('cloud schema privacy', () => {
  it('has no free-text or identifying event columns', async () => {
    const schema = await readFile('db/schema.sql', 'utf8');
    expect(schema).not.toMatch(
      /student|guardian|parent_response|draft|facts|address|phone|raw_header|raw_ip|client_ip|forwarded_for|ip_address|\bip\b/i,
    );
    expect(schema).toContain('workspace_hash');
    expect(schema).toContain('follow_up_at');
    expect(schema).toMatch(/follow_up_at date/i);
    expect(schema).toContain('client_updated_at');
    expect(schema).toContain('source_rate_limits');
    expect(schema).toContain('source_hash');
    expect(schema).not.toMatch(
      /source_hash\s+text[^;]*REFERENCES\s+workspaces/i,
    );
  });
});
