/**
 * mockData.test.js — Tests for demo authentication and account-state handling.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { describe, expect, it } from 'vitest';
import { demoUsers, getDemoUser } from './mockData.js';

describe('mockData', () => {
  it('does not seed passwords into the local user registry', () => {
    expect(demoUsers.every((user) => !('password' in user))).toBe(true);
  });
  it('never returns the demo password as part of a signed-in identity', () => {
    expect(getDemoUser('employee@officeflow.test', 'demo123')).not.toHaveProperty('password');
  });

  it('uses managed account roles and blocks inactive accounts at demo login', () => {
    localStorage.setItem('officeflow:users', JSON.stringify([
      { id: 'new-1', name: 'New User', email: 'new@officeflow.test', role: 'hr', active: true },
      { id: 'employee-1', name: 'Ayesha', email: 'employee@officeflow.test', role: 'employee', active: false },
    ]));
    expect(getDemoUser('new@officeflow.test', 'demo123')).toMatchObject({ role: 'hr' });
    expect(getDemoUser('employee@officeflow.test', 'demo123')).toBeNull();
  });
  it('returns a demo user for valid credentials and no user for invalid credentials', () => {
    expect(getDemoUser('employee@officeflow.test', 'demo123')).toMatchObject({ role: 'employee' });
    expect(getDemoUser('employee@officeflow.test', 'wrong-password')).toBeNull();
  });
});
