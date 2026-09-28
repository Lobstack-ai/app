import { describe, expect, it } from 'vitest';
import { parseArgs } from './config.js';

describe('the sign-in mode', () => {
  /* The app's Sign in button starts the same server with the same profile
     flags plus --signin: one profile resolution for the window and the bot. */
  it('is off unless asked for, and resolves the same profile directory', () => {
    const tools = parseArgs(['--allow=*', '--profile=work--bot_1'], {});
    const window = parseArgs(['--allow=*', '--profile=work--bot_1', '--signin=https://app.example.com/login'], {});
    expect(tools.signinUrl).toBeNull();
    expect(window.signinUrl).toBe('https://app.example.com/login');
    expect(window.userDataDir).toBe(tools.userDataDir);
  });
});
