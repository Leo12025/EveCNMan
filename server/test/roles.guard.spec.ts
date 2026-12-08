import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../src/common/guards/roles.guard';

function makeContext(role?: string) {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) }),
  } as any;
}

describe('RolesGuard', () => {
  const reflector = { getAllAndOverride: jest.fn() } as unknown as Reflector;
  const guard = new RolesGuard(reflector);
  const mockRoles = reflector.getAllAndOverride as jest.Mock;

  beforeEach(() => mockRoles.mockReset());

  it('列出多个角色时任意一个即可通过', () => {
    mockRoles.mockReturnValue(['officer', 'admin']);
    expect(guard.canActivate(makeContext('officer'))).toBe(true);
    expect(guard.canActivate(makeContext('admin'))).toBe(true);
    expect(() => guard.canActivate(makeContext('member'))).toThrow(/权限不足/);
  });

  it('admin 等级高于 officer', () => {
    mockRoles.mockReturnValue(['admin']);
    expect(() => guard.canActivate(makeContext('officer'))).toThrow(/权限不足/);
    expect(guard.canActivate(makeContext('admin'))).toBe(true);
    expect(guard.canActivate(makeContext('super_admin'))).toBe(true);
  });
});
