import { RecruitService } from '../src/members/recruit.service';

describe('入团技能门槛校验', () => {
  function makeService(payload: any, membership: any = null) {
    const saved: any[] = [];
    const recruits = {
      create: jest.fn((data: any) => data),
      save: jest.fn(async (data: any) => { saved.push(data); return data; }),
    };
    const gates = {
      findOne: jest.fn().mockResolvedValue({
        enabled: true,
        autoReject: true,
        minSp: 100,
        minSecurity: -10,
        requiredSkills: '[123, 456]',
      }),
    };
    const snapshots = {
      findOne: jest.fn().mockResolvedValue({ payload: JSON.stringify(payload) }),
    };
    const memberships = {
      findOne: jest.fn().mockResolvedValue(membership),
    };
    const service = new RecruitService(recruits as any, gates as any, memberships as any, snapshots as any);
    return { service, saved, recruits };
  }

  it('按 skills.skills / skills.totalSp 读取快照并通过门槛', async () => {
    const { service, saved } = makeService({
      skills: {
        totalSp: 500,
        skills: [
          { skill_id: 123, trained_skill_level: 4 },
          { skill_id: 456, trained_skill_level: 3 },
        ],
      },
    }, { securityStatus: 0 });

    await service.submit({ characterName: '测试角色', characterId: 99, orgId: 1 });

    const result = JSON.parse(saved[0].gateResult);
    expect(result.passed).toBe(true);
    expect(result.sp).toBe(500);
    expect(result.missingSkills).toEqual([]);
    expect(saved[0].status).toBe('pending');
  });

  it('缺少必需技能时拒绝并给出缺失 ID', async () => {
    const { service, saved } = makeService({
      skills: { totalSp: 500, skills: [{ skill_id: 123, trained_skill_level: 4 }] },
    }, { securityStatus: 0 });

    await service.submit({ characterName: '测试角色', characterId: 99, orgId: 1 });

    const result = JSON.parse(saved[0].gateResult);
    expect(result.passed).toBe(false);
    expect(result.missingSkills).toEqual([456]);
    expect(saved[0].status).toBe('rejected');
  });

  it('SP 不足时拒绝，快照结构异常时按 0 处理', async () => {
    const { service, saved } = makeService({
      skills: { totalSp: 10, skills: [{ skill_id: 123 }, { skill_id: 456 }] },
    }, { securityStatus: 0 });

    await service.submit({ characterName: '测试角色', characterId: 99, orgId: 1 });

    const result = JSON.parse(saved[0].gateResult);
    expect(result.passed).toBe(false);
    expect(result.sp).toBe(10);
    expect(result.missingSkills).toEqual([]);
  });
});
