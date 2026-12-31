// Cypress uses its own TypeScript configuration without the app's path aliases.
// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths
import {
  MediaRequestStatus,
  MediaStatus,
  RequestBoostStatus,
} from '../../server/constants/media';

const requestId = 101;
const mediaId = 201;
const boostId = 401;
const submitUrl = `/api/v1/request/${requestId}/boost`;
const reviewUrl = `/api/v1/request/boost/${boostId}/status`;

interface Boost {
  id: number;
  requestId: number;
  is4k: boolean;
  isSuperBoost: boolean;
  status: RequestBoostStatus;
  waitingForItem: boolean;
  canUpgrade: boolean;
}

const makeBoost = (overrides: Partial<Boost> = {}): Boost => ({
  id: boostId,
  requestId,
  is4k: false,
  isSuperBoost: false,
  status: RequestBoostStatus.PENDING,
  waitingForItem: false,
  canUpgrade: true,
  ...overrides,
});

const stubRequests = ({
  is4k = false,
  linked = true,
  requestStatus = MediaRequestStatus.APPROVED,
  mediaStatus = MediaStatus.PROCESSING,
  initialBoost,
}: {
  is4k?: boolean;
  linked?: boolean;
  requestStatus?: MediaRequestStatus;
  mediaStatus?: MediaStatus;
  initialBoost?: Boost;
} = {}) => {
  let boost = initialBoost;

  cy.fixture('requests.json').then((fixture) => {
    const request = Cypress._.cloneDeep(fixture.results[0]);
    request.is4k = is4k;
    request.status = requestStatus;
    request.media[is4k ? 'status4k' : 'status'] = mediaStatus;
    if (linked) {
      request.media[is4k ? 'serviceId4k' : 'serviceId'] = 0;
      request.media[is4k ? 'externalServiceId4k' : 'externalServiceId'] = 50;
    }
    cy.intercept('GET', '/api/v1/request?*', (req) => {
      const pendingOnly = req.query.filter === 'pendingboosts';
      const results =
        pendingOnly && boost?.status !== RequestBoostStatus.PENDING
          ? []
          : [request];
      if (pendingOnly) req.alias = 'pendingBoosts';
      req.reply({
        ...fixture,
        results,
        pageInfo: {
          ...fixture.pageInfo,
          results: results.length,
        },
      });
    }).as('getRequests');

    cy.intercept('GET', `/api/v1/request/${requestId}`, request);
    cy.intercept('GET', '/api/v1/movie/438148', {
      id: 438148,
      title: 'Minions: The Rise of Gru',
      releaseDate: '2022-07-01',
      posterPath: null,
      backdropPath: null,
    }).as('getMovie');
  });

  cy.intercept('GET', `/api/v1/request/boost?mediaId=${mediaId}`, (req) =>
    req.reply(boost ? [boost] : [])
  ).as('getBoosts');

  // Tests control the server's state transitions, but still verify the
  // outgoing requests and the resulting rendering of the real UI.
  return {
    setBoost: (next?: Boost) => {
      boost = next;
    },
  };
};

const visitRequests = () => {
  cy.visit('/requests?filter=all');
  cy.wait(['@getRequests', '@getMovie', '@getBoosts']);
  cy.contains('Minions: The Rise of Gru').should('be.visible');
};

const submitBoost = (label: string, notice: string) => {
  cy.contains('button', new RegExp(`^${Cypress._.escapeRegExp(label)}$`))
    .should('be.enabled')
    .click();
  cy.get('[data-testid=modal-title]').should('have.text', label);
  cy.contains(notice).should('be.visible');
  cy.get('[data-testid=modal-ok-button]').click();
};

const setUserBoostPermissions = (permissions: number) => {
  cy.intercept('GET', '/api/v1/auth/me', (req) => {
    req.continue((res) => {
      if (res.body.email === Cypress.expose('USER_EMAIL')) {
        // Permission.REQUEST | Permission.REQUEST_VIEW: allow the test user
        // to see requests submitted by other users, without manager privileges.
        res.body.permissions = (1 << 5) | (1 << 14);
        res.body.boostPermissions = permissions;
      }
    });
  });
};

describe('Request Boosts', () => {
  beforeEach(() => {
    cy.viewport(1280, 800);
  });

  it('lets a user resubmit a declined Boost and a manager approve the new submission', () => {
    cy.loginAsUser();
    setUserBoostPermissions(1 << 1); // BoostPermission.BOOST_MOVIE
    const state = stubRequests();

    cy.intercept('POST', submitUrl, (req) => {
      expect(req.body).to.deep.equal({ isSuperBoost: false });
      const pending = makeBoost();
      state.setBoost(pending);
      req.reply(201, pending);
    }).as('submitBoost');

    visitRequests();
    cy.contains('button', /^Super Boost$/).should('not.exist');
    submitBoost('Boost', 'Boost will need approval from a request manager.');
    cy.wait('@submitBoost');
    cy.contains('Boost · Pending').should('be.visible');
    cy.contains('button', /^Boost$/).should('not.exist');
    cy.contains('button', /^Approve Boost$/).should('not.exist');
    cy.contains('button', /^Decline Boost$/).should('not.exist');

    cy.loginAsAdmin();
    visitRequests();
    cy.get('#filter').select('pendingboosts');
    cy.wait('@pendingBoosts');
    cy.contains('button', /^Approve Boost$/).should('be.enabled');

    cy.intercept('PUT', reviewUrl, (req) => {
      expect(req.body).to.deep.equal({
        isSuperBoost: false,
        status: RequestBoostStatus.DECLINED,
      });
      const declined = makeBoost({ status: RequestBoostStatus.DECLINED });
      state.setBoost(declined);
      req.reply(declined);
    }).as('declineBoost');

    cy.contains('button', /^Decline Boost$/).click();
    cy.wait('@declineBoost');
    cy.wait('@pendingBoosts').its('response.body.results').should('be.empty');
    cy.contains('Minions: The Rise of Gru').should('not.exist');

    cy.loginAsUser();
    visitRequests();
    cy.contains('Boost · Declined').should('be.visible');

    cy.intercept('POST', submitUrl, (req) => {
      expect(req.body).to.deep.equal({ isSuperBoost: false });
      const pending = makeBoost();
      state.setBoost(pending);
      req.reply(200, pending);
    }).as('resubmitBoost');
    submitBoost('Boost', 'Boost will need approval from a request manager.');
    cy.wait('@resubmitBoost');
    cy.contains('Boost · Pending').should('be.visible');
    cy.contains('button', /^Boost$/).should('not.exist');

    cy.loginAsAdmin();
    visitRequests();
    cy.intercept('PUT', reviewUrl, (req) => {
      expect(req.body).to.deep.equal({
        isSuperBoost: false,
        status: RequestBoostStatus.APPROVED,
      });
      const approved = makeBoost({ status: RequestBoostStatus.APPROVED });
      state.setBoost(approved);
      req.reply(approved);
    }).as('approveBoost');
    cy.contains('button', /^Approve Boost$/).click();
    cy.wait('@approveBoost');
    cy.contains('Boost · Approved').should('be.visible');
    cy.then(() => {
      state.setBoost(makeBoost({ status: RequestBoostStatus.APPLIED }));
    });
    cy.contains('Boosted', { timeout: 10000 }).should('be.visible');
    cy.contains('button', /^Boost$/).should('not.exist');
  });

  it('auto-approves a 4K Super Boost upgrade and lets a manager remove it', () => {
    cy.loginAsAdmin();
    const state = stubRequests({
      is4k: true,
      initialBoost: makeBoost({
        is4k: true,
        status: RequestBoostStatus.APPLIED,
      }),
    });
    const superBoost = makeBoost({
      is4k: true,
      isSuperBoost: true,
      canUpgrade: false,
      status: RequestBoostStatus.APPROVED,
    });

    cy.intercept('POST', submitUrl, (req) => {
      expect(req.body).to.deep.equal({ isSuperBoost: true });
      state.setBoost(superBoost);
      req.reply(200, superBoost);
    }).as('submitSuperBoost');

    visitRequests();
    cy.contains('Boosted (4K)').should('be.visible');
    cy.contains('button', /^Boost \(4K\)$/).should('not.exist');
    submitBoost(
      'Super Boost (4K)',
      'Super Boost (4K) will be approved automatically.'
    );
    cy.wait('@submitSuperBoost');
    cy.contains('Super Boost (4K) · Approved').should('be.visible');
    cy.then(() => {
      state.setBoost({ ...superBoost, status: RequestBoostStatus.APPLIED });
    });
    cy.contains('Super Boosted (4K)', { timeout: 10000 }).should('be.visible');
    cy.contains('button', /^Super Boost \(4K\)$/).should('not.exist');

    cy.intercept('DELETE', `/api/v1/request/boost/${boostId}?*`, (req) => {
      expect(req.query.type).to.equal('superBoost');
      state.setBoost();
      req.reply(204);
    }).as('removeSuperBoost');
    cy.contains('button', 'Remove Super Boost').as('removeButton').click();
    cy.get('@removeButton').contains('Are you sure?').should('be.visible');
    cy.get('@removeButton').click();
    cy.wait('@removeSuperBoost');
    cy.contains('Super Boosted (4K)').should('not.exist');
    cy.contains('button', /^Super Boost \(4K\)$/).should('be.enabled');
  });

  it('lets a user with the Super Boost grant resubmit a declined Super Boost', () => {
    cy.loginAsUser();
    setUserBoostPermissions(1 << 7); // BoostPermission.SUPER_BOOST_MOVIE
    const declined = makeBoost({
      isSuperBoost: true,
      canUpgrade: false,
      status: RequestBoostStatus.DECLINED,
    });
    const state = stubRequests({ initialBoost: declined });
    cy.intercept('POST', submitUrl, (req) => {
      expect(req.body).to.deep.equal({ isSuperBoost: true });
      const pending = { ...declined, status: RequestBoostStatus.PENDING };
      state.setBoost(pending);
      req.reply(200, pending);
    }).as('resubmitSuperBoost');

    visitRequests();
    cy.contains('Super Boost · Declined').should('be.visible');
    cy.contains('button', /^Boost$/).should('not.exist');
    submitBoost(
      'Super Boost',
      'Super Boost will need approval from a request manager.'
    );
    cy.wait('@resubmitSuperBoost');
    cy.contains('Super Boost · Pending').should('be.visible');
    cy.contains('button', /^Super Boost$/).should('not.exist');
  });

  it('does not allow an unlinked boost to be approved yet', () => {
    cy.loginAsAdmin();
    stubRequests({
      linked: false,
      initialBoost: makeBoost({ waitingForItem: true }),
    });
    visitRequests();
    cy.contains('Boost · Waiting for item').should('be.visible');
    cy.contains('button', /^Approve Boost$/).should('be.disabled');
    cy.contains('button', /^Decline Boost$/).should('be.enabled');
  });

  it('does not offer boosts to a user without the matching grant', () => {
    cy.loginAsUser();
    setUserBoostPermissions(0);
    stubRequests();
    visitRequests();
    cy.contains('button', /^Boost$/).should('not.exist');
    cy.contains('button', /^Super Boost$/).should('not.exist');
  });

  it('does not offer boosts for a request that is still pending approval', () => {
    cy.loginAsAdmin();
    stubRequests({
      requestStatus: MediaRequestStatus.PENDING,
      mediaStatus: MediaStatus.PENDING,
    });
    visitRequests();
    cy.contains('button', /^Approve$/).should('be.enabled');
    cy.contains('button', /^Boost$/).should('not.exist');
    cy.contains('button', /^Super Boost$/).should('not.exist');
  });

  it('does not offer boosts for available media', () => {
    cy.loginAsAdmin();
    // Even before the request is marked completed, available media cannot be boosted.
    stubRequests({ mediaStatus: MediaStatus.AVAILABLE });
    visitRequests();
    cy.contains('button', /^Boost$/).should('not.exist');
    cy.contains('button', /^Super Boost$/).should('not.exist');
  });
});
