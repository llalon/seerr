import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import { revalidatePoints } from '@app/hooks/usePoints';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { ArrowDownOnSquareIcon } from '@heroicons/react/24/outline';
import type { PointsSettings } from '@server/lib/points/config';
import { MAX_POINTS } from '@server/lib/points/config';
import axios from 'axios';
import { Field, Form, Formik } from 'formik';
import { useIntl } from 'react-intl';
import useSWR from 'swr';
import * as Yup from 'yup';

const messages = defineMessages('components.Settings.SettingsPoints', {
  title: 'Points',
  pointsSettings: 'Points Settings',
  description:
    'Configure the cost of requests and boosts. Users can have negative balances.',
  requestCost: 'Request cost',
  boostCost: 'Boost cost',
  superBoostCost: 'Super Boost cost',
  validationCost: 'Enter a whole number between 0 and {max, number}.',
  success: 'Points settings saved.',
  failure: 'Could not save points settings.',
  loadError: 'Could not load points settings.',
});

const costFields = ['requestCost', 'boostCost', 'superBoostCost'] as const;

export default function SettingsPoints() {
  const intl = useIntl();
  const { addToast } = useToasts();
  const {
    data,
    error,
    mutate: revalidate,
  } = useSWR<PointsSettings>('/api/v1/settings/points');

  const validationMessage = intl.formatMessage(messages.validationCost, {
    max: MAX_POINTS,
  });
  const costSchema = Yup.string()
    .required(validationMessage)
    .matches(/^\d+$/, validationMessage)
    .test(
      'max-cost',
      validationMessage,
      (value) => Number(value) <= MAX_POINTS
    );
  const validationSchema = Yup.object({
    requestCost: costSchema,
    boostCost: costSchema,
    superBoostCost: costSchema,
  });

  if (!data)
    return error ? (
      <p>{intl.formatMessage(messages.loadError)}</p>
    ) : (
      <LoadingSpinner />
    );
  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.title),
          intl.formatMessage(globalMessages.settings),
        ]}
      />
      <div className="mb-6">
        <h3 className="heading">
          {intl.formatMessage(messages.pointsSettings)}
        </h3>
        <p className="description">
          {intl.formatMessage(messages.description)}
        </p>
      </div>
      <Formik
        initialValues={{
          requestCost: String(data.requestCost),
          boostCost: String(data.boostCost),
          superBoostCost: String(data.superBoostCost),
        }}
        validationSchema={validationSchema}
        enableReinitialize
        onSubmit={async (values) => {
          try {
            await axios.post('/api/v1/settings/points', {
              requestCost: Number(values.requestCost),
              boostCost: Number(values.boostCost),
              superBoostCost: Number(values.superBoostCost),
            });
            await revalidate();
            revalidatePoints();
            addToast(intl.formatMessage(messages.success), {
              appearance: 'success',
              autoDismiss: true,
            });
          } catch {
            addToast(intl.formatMessage(messages.failure), {
              appearance: 'error',
              autoDismiss: true,
            });
          }
        }}
      >
        {({ isSubmitting, isValid, errors, touched }) => (
          <Form className="section" data-testid="settings-points-form">
            {costFields.map((name) => (
              <div key={name} className="form-row">
                <label htmlFor={name} className="text-label">
                  {intl.formatMessage(messages[name])}
                </label>
                <div className="form-input-area">
                  <Field
                    type="text"
                    inputMode="numeric"
                    className="short"
                    name={name}
                    id={name}
                  />
                  {errors[name] && touched[name] && (
                    <div className="error">{errors[name]}</div>
                  )}
                </div>
              </div>
            ))}
            <div className="actions">
              <div className="flex justify-end">
                <span className="ml-3 inline-flex rounded-md shadow-sm">
                  <Button
                    buttonType="primary"
                    type="submit"
                    disabled={isSubmitting || !isValid}
                  >
                    <ArrowDownOnSquareIcon />
                    <span>
                      {intl.formatMessage(
                        isSubmitting
                          ? globalMessages.saving
                          : globalMessages.save
                      )}
                    </span>
                  </Button>
                </span>
              </div>
            </div>
          </Form>
        )}
      </Formik>
    </>
  );
}
