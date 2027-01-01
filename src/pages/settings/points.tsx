import SettingsLayout from '@app/components/Settings/SettingsLayout';
import SettingsPoints from '@app/components/Settings/SettingsPoints';
import useRouteGuard from '@app/hooks/useRouteGuard';
import { Permission } from '@app/hooks/useUser';
import type { NextPage } from 'next';

const SettingsPointsPage: NextPage = () => {
  useRouteGuard(Permission.ADMIN);
  return (
    <SettingsLayout>
      <SettingsPoints />
    </SettingsLayout>
  );
};

export default SettingsPointsPage;
