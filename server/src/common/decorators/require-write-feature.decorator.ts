import { SetMetadata } from '@nestjs/common';

export const WRITE_FEATURE_META = 'esiWriteFeature';

/** 标记接口所需的 ESI 写功能开关；功能默认关闭，须由超级管理员开启 */
export const RequireWriteFeature = (feature: string) => SetMetadata(WRITE_FEATURE_META, feature);
