import { SetMetadata } from '@nestjs/common';
export const OWNER_PARAM_KEY = 'ownerParam';
export const OwnerParam = (param = 'userId') => SetMetadata(OWNER_PARAM_KEY, param);
