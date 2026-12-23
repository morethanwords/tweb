import pause from '@helpers/schedulers/pause';

export default function rejectsLater(error: ApiError): Promise<never> {
  return pause(0).then(() => {
    throw error;
  });
}
