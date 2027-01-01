/**
 * SystemSettings.test.jsx — Tests for settings validation and persistence.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';
import SystemSettings from './SystemSettings.jsx';

/**
 * Sign in as the given role and render the settings form.
 */
function mount(role = 'admin') {
  sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: `${role}-1`, name: role === 'employee' ? 'Ayesha Rahman' : 'Demo user', email: `${role}@officeflow.test`, role }));
  return render(<AuthProvider><SystemSettings /></AuthProvider>);
}

describe('SystemSettings', () => {
  it('saves organization policies as numeric quotas and a banner', () => {
    mount();
    expect(screen.getByLabelText('Annual leave (days)')).toHaveValue(18);
    fireEvent.change(screen.getByLabelText('Annual leave (days)'), { target: { value: '24' } });
    fireEvent.change(screen.getByLabelText('Announcement'), { target: { value: 'Office closed Friday' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(JSON.parse(localStorage.getItem('officeflow:settings'))).toMatchObject({ annualLeave: 24, sickLeave: 10, casualLeave: 12, announcement: 'Office closed Friday' });
    expect(screen.getByRole('status')).toHaveTextContent('Settings saved');
  });
  it('rejects invalid leave quotas and reversed working hours', () => {
    mount();
    fireEvent.change(screen.getByLabelText('Sick leave (days)'), { target: { value: '-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(screen.getByText('Leave quotas must be whole numbers between 0 and 365.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Sick leave (days)'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Working day ends'), { target: { value: '08:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(screen.getByText('Working end time must be after the start time.')).toBeInTheDocument();
  });
  it('restores settings after remount', () => {
    localStorage.setItem('officeflow:settings', JSON.stringify({ annualLeave: 30, sickLeave: 11, casualLeave: 14, workingStart: '10:00', workingEnd: '19:00', announcement: 'Welcome!' }));
    mount();
    expect(screen.getByLabelText('Annual leave (days)')).toHaveValue(30);
    expect(screen.getByLabelText('Announcement')).toHaveValue('Welcome!');
  });
  it('denies employee access', () => {
    mount('employee');
    expect(screen.queryByRole('button', { name: 'Save settings' })).not.toBeInTheDocument();
  });

});
