import Modal from '@app/components/Common/Modal';
import { revalidatePoints } from '@app/hooks/usePoints';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { MAX_POINTS } from '@server/lib/points/config';
import axios from 'axios';
import { useState } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Points.Adjustment', {
  title: 'Adjust points',
  amount: 'Points adjustment',
  amountTip:
    'Enter a positive number to award points or a negative number to deduct points.',
  reason: 'Reason (optional)',
  invalid:
    'Enter a nonzero whole number between -{max, number} and {max, number}.',
  success: 'Points balance adjusted successfully.',
  failure: 'Could not adjust points.',
});

const AdjustPointsModal = ({
  userId,
  onCancel,
  onComplete,
}: {
  userId: number;
  onCancel: () => void;
  onComplete: () => void;
}) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const valid =
    /^-?\d+$/.test(amount) &&
    Number(amount) !== 0 &&
    Math.abs(Number(amount)) <= MAX_POINTS;

  const adjust = async () => {
    if (!valid || isSaving) return;
    try {
      setIsSaving(true);
      await axios.post(`/api/v1/user/${userId}/points/adjust`, {
        amount: Number(amount),
        description,
      });
      revalidatePoints();
      addToast(intl.formatMessage(messages.success), {
        appearance: 'success',
        autoDismiss: true,
      });
      onComplete();
    } catch {
      addToast(intl.formatMessage(messages.failure), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      title={intl.formatMessage(messages.title)}
      onCancel={isSaving ? undefined : onCancel}
      onOk={adjust}
      okDisabled={!valid || isSaving}
      okText={intl.formatMessage(
        isSaving ? globalMessages.saving : globalMessages.save
      )}
    >
      <div className="form-row">
        <label htmlFor="pointsAmount" className="text-label">
          {intl.formatMessage(messages.amount)}
          <span className="label-tip">
            {intl.formatMessage(messages.amountTip)}
          </span>
        </label>
        <div className="form-input-area">
          <input
            id="pointsAmount"
            type="text"
            className="short"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            disabled={isSaving}
          />
          {amount !== '' && !valid && (
            <div className="error">
              {intl.formatMessage(messages.invalid, { max: MAX_POINTS })}
            </div>
          )}
        </div>
      </div>
      <div className="form-row">
        <label htmlFor="pointsReason" className="text-label">
          {intl.formatMessage(messages.reason)}
        </label>
        <div className="form-input-area">
          <input
            id="pointsReason"
            type="text"
            maxLength={500}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            disabled={isSaving}
          />
        </div>
      </div>
    </Modal>
  );
};

export default AdjustPointsModal;
