import { api } from '../utils/api';
import { login } from './authService';

jest.mock('../utils/api', () => ({ api: { post: jest.fn() } }));

test('login posts backend credentials and returns the backend JWT identity', async () => {
  const response = { token: 'jwt-value', user: { userid: 'u-1', employeeId: 'u-1', role: 'USER' } };
  api.post.mockResolvedValue(response);

  await expect(login('u-1', 'password')).resolves.toEqual(response);
  expect(api.post).toHaveBeenCalledWith('/auth/login', { userid: 'u-1', password: 'password' });
});

test('login rejects malformed backend responses without inventing identity', async () => {
  api.post.mockResolvedValue({ user: { userid: 'u-1' } });
  await expect(login('u-1', 'password')).rejects.toThrow('ข้อมูลการเข้าสู่ระบบไม่ถูกต้อง');
});
