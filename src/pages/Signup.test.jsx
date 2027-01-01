import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import Signup from './Signup.jsx';

const accepted = 'Registration request received. If email confirmation is required, check your inbox before signing in.';
const password = ' Aa1! ';
const reply = (body, status = 202) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

function setup(fetchMock = vi.fn().mockResolvedValue(reply({ message: accepted }))) {
  vi.stubGlobal('fetch', fetchMock);
  render(<MemoryRouter><Signup /></MemoryRouter>);
  return fetchMock;
}

function fill(values = {}) {
  const form = { 'Full name': '  Ayesha  ', 'Email address': '  AYESHA@example.test  ',
    Password: password, 'Confirm password': password, ...values };
  for (const [label, value] of Object.entries(form)) fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

afterEach(() => vi.unstubAllGlobals());

describe('Signup API integration', () => {
  it('validates empty fields before making an HTTP request', () => {
    const fetchMock = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Full name is required.')).toBeInTheDocument();
    expect(screen.getByText('Email is required.')).toBeInTheDocument();
    expect(screen.getByText('Password is required.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends only account fields and preserves the password; confirmation stays in the browser', async () => {
    const fetchMock = setup();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show confirm password' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText(accepted)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, options] = fetchMock.mock.calls[0];
    expect(path).toBe('/api/auth/register');
    expect(options.method).toBe('POST');
    expect(options.credentials).toBe('same-origin');
    expect(JSON.parse(options.body)).toEqual({ name: 'Ayesha', email: 'AYESHA@example.test', password });
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByLabelText('Confirm password')).toHaveValue('');
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    expect(screen.getByLabelText('Confirm password')).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: 'Show password' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Show confirm password' })).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.length).toBe(0);
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
  });

  it('prevents duplicate submissions and disables the form until the result arrives', async () => {
    let finish;
    const fetchMock = setup(vi.fn(() => new Promise(resolve => { finish = resolve; })));
    fill();
    const button = screen.getByRole('button', { name: 'Create account' });
    const form = button.closest('form');
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Creating account...' })).toBeDisabled();
    expect(screen.getByLabelText('Email address')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Show password' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Show confirm password' })).toBeDisabled();
    finish(reply({ message: accepted }));
    expect(await screen.findByText(accepted)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create account' })).toBeEnabled();
  });

  it('does not submit mismatched password confirmation', () => {
    const fetchMock = setup();
    fill({ 'Confirm password': 'a different password' });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Passwords do not match.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('counts Unicode code points for the password minimum instead of UTF-16 units', () => {
    const fetchMock = setup();
    fill({ Password: 'Aa1!🔐', 'Confirm password': 'Aa1!🔐' });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Password must be at least 6 characters.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts Unicode names and a ten-code-point password without counting surrogates twice', async () => {
    const fetchMock = setup();
    const unicodePassword = `Aa1!${'🔐'.repeat(6)}`;
    fill({ 'Full name': '😀'.repeat(120), Password: unicodePassword, 'Confirm password': unicodePassword });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText(accepted)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects passwords beyond ten characters before submitting', () => {
    const fetchMock = setup();
    fill({ Password: 'Abcdef1234!', 'Confirm password': 'Abcdef1234!' });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Password must be at most 10 characters.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['abcdef1!', 'Include at least one uppercase letter (A-Z).'],
    ['ABCDEF1!', 'Include at least one lowercase letter (a-z).'],
    ['Abcdef!', 'Include at least one number (0-9).'],
    ['Abcdef1', 'Include at least one special character (for example !, @ or #).'],
  ])('explains the missing password requirement for %s', (value, message) => {
    const fetchMock = setup();
    fill({ Password: value, 'Confirm password': value });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('updates the visible requirement checklist and character count as the user types', () => {
    const fetchMock = setup();
    const passwordInput = screen.getByLabelText('Password');
    const list = screen.getByRole('list', { name: 'Password requirements' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(5);
    expect(screen.getByText('0/10 characters')).toBeInTheDocument();
    for (const row of rows) expect(row).toHaveTextContent('not met');
    fireEvent.change(passwordInput, { target: { value: 'abcde1' } });
    expect(screen.getByText('6/10 characters')).toBeInTheDocument();
    expect(rows[0]).toHaveTextContent(' — met');
    expect(rows[1]).toHaveTextContent('not met');
    expect(rows[2]).toHaveTextContent(' — met');
    expect(rows[3]).toHaveTextContent(' — met');
    expect(rows[4]).toHaveTextContent('not met');
    fireEvent.change(passwordInput, { target: { value: 'Abcde1' } });
    expect(rows[4]).toHaveTextContent('not met');
    fireEvent.change(passwordInput, { target: { value: 'Abcd1!' } });
    for (const row of rows) {
      expect(row).toHaveTextContent(' — met');
      expect(row).not.toHaveTextContent('not met');
    }
    expect(passwordInput).toHaveAttribute('aria-describedby', 'signup-password-rules');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows and hides each password independently without modifying values or submitting the form', () => {
    const fetchMock = setup();
    fill();
    const first = screen.getByLabelText('Password');
    const confirmation = screen.getByLabelText('Confirm password');
    expect(first).toHaveAttribute('type', 'password');
    expect(confirmation).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: 'Show password' })).toHaveAttribute('aria-controls', first.id);
    expect(screen.getByRole('button', { name: 'Show confirm password' })).toHaveAttribute('aria-controls', confirmation.id);
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(first).toHaveAttribute('type', 'text');
    expect(confirmation).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Show confirm password' }));
    expect(confirmation).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(first).toHaveAttribute('type', 'password');
    expect(confirmation).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: 'Hide confirm password' }));
    expect(confirmation).toHaveAttribute('type', 'password');
    expect(first).toHaveValue(password);
    expect(confirmation).toHaveValue(password);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows safe server field errors and allows correction after rejection', async () => {
    setup(vi.fn().mockResolvedValue(reply({ error: {
      code: 'VALIDATION_ERROR', message: 'Please check the submitted details.',
      fieldErrors: { password: 'Choose a stronger password.', unrelated: 'ignored-field' },
    } }, 400)));
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Choose a stronger password.')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Please check the submitted details.');
    expect(screen.queryByText('ignored-field')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create account' })).toBeEnabled();
    expect(screen.getByLabelText('Password')).toHaveValue(password);
  });

  it('shows a network error without exposing diagnostics or automatically retrying', async () => {
    const fetchMock = setup(vi.fn().mockRejectedValue(new Error('private-internal-diagnostic')));
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Could not reach the server. Please try again.')).toBeInTheDocument();
    expect(screen.queryByText('private-internal-diagnostic')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('handles rate limits and server outages without a success message', async () => {
    setup(vi.fn().mockResolvedValue(reply({ error: {
      code: 'RATE_LIMITED', message: 'Too many registration attempts. Please try again later.', fieldErrors: {},
    } }, 429)));
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many registration attempts.');
    expect(screen.queryByText(accepted)).not.toBeInTheDocument();
  });

  it('treats an invalid successful response as an unconfirmed result', async () => {
    setup(vi.fn().mockResolvedValue(reply({ unexpected: true })));
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not confirm your registration.');
  });

  it('handles non-JSON responses without displaying HTML or raw error contents', async () => {
    setup(vi.fn().mockResolvedValue({ ok: false, status: 502, json: async () => { throw new Error('<html>internal failure</html>'); } }));
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not confirm the result.');
    expect(screen.queryByText(/<html>/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create account' })).toBeEnabled());
  });
});
