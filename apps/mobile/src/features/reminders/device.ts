import { requireOptionalNativeModule } from 'expo';
import { reminderChoice } from '@/storage/reminderChoice';
import { DayController, type Device } from './controller';

const companion = requireOptionalNativeModule<Device>('TravelCompanion');
export const dayController = companion?.journeyCapabilities
  ? new DayController(companion, reminderChoice)
  : null;
