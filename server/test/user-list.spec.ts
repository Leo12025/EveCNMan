import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { UserController } from '../src/auth/user.controller';

describe('UserController', () => {
  let users: any;
  let accounts: any;
  let controller: UserController;

  beforeEach(() => {
    users = { find: jest.fn(), findOne: jest.fn(), save: jest.fn(), create: jest.fn() };
    const qb: any = {};
    for (const method of ['select', 'addSelect', 'leftJoin', 'where']) {
      qb[method] = jest.fn().mockReturnValue(qb);
    }
    qb.getRawMany = jest.fn().mockResolvedValue([]);
    accounts = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
    controller = new UserController(users, accounts, {} as any);
  });

  it('hides corrupted usernames in the admin list', async () => {
    users.find.mockResolvedValue([
      { id: 14, username: '?????', kind: 'platform', role: 'member', isActive: true, createdAt: new Date() },
      { id: 9, username: 'leo', kind: 'platform', role: 'super_admin', isActive: true, createdAt: new Date() },
    ]);

    const result: any[] = await controller.list();

    expect(result.map((r) => r.username)).toEqual(['待修复用户名 #14', 'leo']);
    expect(result[0].usernameCorrupted).toBe(true);
    expect(result[1].usernameCorrupted).toBe(false);
  });

  it('rejects creating a platform account with a corrupted username', async () => {
    await expect(controller.create({ username: '?????', password: 'secret1' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(users.save).not.toHaveBeenCalled();
  });
});
