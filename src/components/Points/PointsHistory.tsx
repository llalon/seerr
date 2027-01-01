import Alert from '@app/components/Common/Alert';
import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import Table from '@app/components/Common/Table';
import AdjustPointsModal from '@app/components/Points/AdjustPointsModal';
import { usePoints } from '@app/hooks/usePoints';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { Transition } from '@headlessui/react';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
} from '@heroicons/react/24/outline';
import type { PointsTransactionsResponse } from '@server/interfaces/api/pointsInterfaces';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Points.History', {
  title: 'Points history',
  balance: 'Balance: {balance, number}',
  empty: 'No points transactions.',
  adjust: 'Adjust points',
  loadError: 'Could not load points history.',
  date: 'Date',
  type: 'Type',
  source: 'Source',
  amount: 'Points',
  reason: 'Reason',
  grant: 'Administrator award',
  deduction: 'Administrator deduction',
  charge: 'Charge',
  refund: 'Refund',
  request: 'Request',
  boost: 'Boost',
  superBoost: 'Super Boost',
});

const PAGE_SIZE = 25;

const PointsHistory = ({ userId }: { userId: number }) => {
  const intl = useIntl();
  const { user, hasPermission } = useUser();
  const admin = hasPermission(Permission.ADMIN);
  const own = userId === user?.id;
  const { balance } = usePoints(userId);
  const [page, setPage] = useState(1);
  const [showAdjustModal, setShowAdjustModal] = useState(false);
  const { data, error, mutate } = useSWR<PointsTransactionsResponse>(
    user && (own || admin)
      ? `/api/v1/user/${userId}/points/transactions?skip=${(page - 1) * PAGE_SIZE}&take=${PAGE_SIZE}`
      : null
  );
  if (!user || (!own && !admin)) return null;

  return (
    <div className="relative z-40 mt-6">
      <Transition
        as="div"
        enter="transition-opacity duration-300"
        enterFrom="opacity-0"
        enterTo="opacity-100"
        leave="transition-opacity duration-300"
        leaveFrom="opacity-100"
        leaveTo="opacity-0"
        show={showAdjustModal}
      >
        <AdjustPointsModal
          userId={userId}
          onCancel={() => setShowAdjustModal(false)}
          onComplete={() => {
            setShowAdjustModal(false);
            setPage(1);
            void mutate();
          }}
        />
      </Transition>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="heading">{intl.formatMessage(messages.title)}</h3>
          {balance !== undefined && (
            <Badge badgeType={balance < 0 ? 'danger' : 'light'}>
              {intl.formatMessage(messages.balance, { balance })}
            </Badge>
          )}
        </div>
        {admin && (
          <Button buttonType="primary" onClick={() => setShowAdjustModal(true)}>
            <PlusIcon />
            <span>{intl.formatMessage(messages.adjust)}</span>
          </Button>
        )}
      </div>
      {error && (
        <Alert type="error">{intl.formatMessage(messages.loadError)}</Alert>
      )}
      {!data && !error && <LoadingSpinner />}
      {data && (
        <>
          <Table>
            <thead>
              <tr>
                {(['date', 'type', 'source', 'amount', 'reason'] as const).map(
                  (column) => (
                    <Table.TH key={column}>
                      {intl.formatMessage(messages[column])}
                    </Table.TH>
                  )
                )}
              </tr>
            </thead>
            <Table.TBody>
              {!data.results.length && (
                <tr>
                  <Table.TD colSpan={5} alignText="center">
                    {intl.formatMessage(messages.empty)}
                  </Table.TD>
                </tr>
              )}
              {data.results.map((entry) => (
                <tr key={entry.id}>
                  <Table.TD className="whitespace-nowrap">
                    {intl.formatDate(entry.createdAt)}{' '}
                    {intl.formatTime(entry.createdAt)}
                  </Table.TD>
                  <Table.TD>
                    {intl.formatMessage(messages[entry.type])}
                  </Table.TD>
                  <Table.TD>
                    {entry.sourceType
                      ? intl.formatMessage(messages[entry.sourceType])
                      : '—'}
                  </Table.TD>
                  <Table.TD>
                    <Badge badgeType={entry.amount < 0 ? 'danger' : 'success'}>
                      {entry.amount > 0 ? '+' : ''}
                      {intl.formatNumber(entry.amount)}
                    </Badge>
                  </Table.TD>
                  <Table.TD className="break-words">
                    {entry.description || '—'}
                  </Table.TD>
                </tr>
              ))}
            </Table.TBody>
          </Table>
          {data.pageInfo.pages > 1 && (
            <nav
              className="mb-4 flex flex-wrap items-center justify-between gap-3"
              aria-label="Pagination"
            >
              <p className="text-sm">
                {intl.formatMessage(globalMessages.showingresults, {
                  from: (page - 1) * PAGE_SIZE + 1,
                  to: (page - 1) * PAGE_SIZE + data.results.length,
                  total: data.pageInfo.results,
                  strong: (msg: ReactNode) => (
                    <span className="font-medium">{msg}</span>
                  ),
                })}
              </p>
              <div className="flex space-x-2">
                <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
                  <ChevronLeftIcon />
                  <span>{intl.formatMessage(globalMessages.previous)}</span>
                </Button>
                <Button
                  disabled={page >= data.pageInfo.pages}
                  onClick={() => setPage(page + 1)}
                >
                  <span>{intl.formatMessage(globalMessages.next)}</span>
                  <ChevronRightIcon />
                </Button>
              </div>
            </nav>
          )}
        </>
      )}
    </div>
  );
};

export default PointsHistory;
