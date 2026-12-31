// API status and permission values, matching the request-list fixture.
const requestStatus = { pending: 1, approved: 2 };
const mediaStatus = { pending: 2, processing: 3, available: 5 };
const boostStatus = { pending: 1, approved: 2, declined: 3, applied: 4 };
const requestPermissions = (1 << 5) | (1 << 14); // REQUEST | REQUEST_VIEW
const boostMovie = 1 << 1;
const superBoostMovie = 1 << 7;

const requestId = 101;
const mediaId = 201;
const boostId = 401;
const submitUrl = `/api/v1/request/${requestId}/boost`;
const reviewUrl = `/api/v1/request/boost/${boostId}/status`;
const boostRequestDetailUrl = /\/api\/v1\/request\/\d+$/;

const pendingBoost = {
  id: boostId,
  requestId,
  is4k: false,
  isSuperBoost: false,
  status: boostStatus.pending,
  waitingForItem: false,
  canUpgrade: true,
};
const declinedBoost = { ...pendingBoost, status: boostStatus.declined };
const approvedBoost = { ...pendingBoost, status: boostStatus.approved };
const appliedBoost = { ...pendingBoost, status: boostStatus.applied };
const applied4kBoost = { ...appliedBoost, is4k: true };
const approved4kSuperBoost = {
  ...approvedBoost,
  is4k: true,
  isSuperBoost: true,
  canUpgrade: false,
};
const applied4kSuperBoost = {
  ...approved4kSuperBoost,
  status: boostStatus.applied,
};

const stubBoostRequests = ({
  is4k = false,
  linked = true,
  status = requestStatus.approved,
  availability = mediaStatus.processing,
  hasPendingBoost = (): boolean => true,
} = {}) => {
  cy.fixture('requests.json').then((fixture) => {
    const requests = Cypress._.cloneDeep(fixture);
    requests.results = requests.results.slice(0, 1);
    requests.pageInfo.results = requests.results.length;
    const request = requests.results[0];
    request.is4k = is4k;
    request.status = status;
    request.media[is4k ? 'status4k' : 'status'] = availability;
    if (linked) {
      request.media[is4k ? 'serviceId4k' : 'serviceId'] = 0;
      request.media[is4k ? 'externalServiceId4k' : 'externalServiceId'] = 50;
    }

    cy.intercept({ method: 'GET', pathname: '/api/v1/request' }, (req) => {
      if (req.query.filter === 'pendingboosts') {
        req.alias = 'pendingBoosts';
        if (!hasPendingBoost()) {
          req.reply({
            ...requests,
            results: [],
            pageInfo: { ...requests.pageInfo, results: 0 },
          });
          return;
        }
      }
      req.reply(requests);
    }).as('getRequests');
    cy.intercept({ method: 'GET', url: boostRequestDetailUrl }, (req) => {
      const id = Number(req.url.match(/\d+$/)[0]);
      req.reply(requests.results.find((request) => request.id === id));
    }).as('getRequest');
  });
};

const stubBoosts = (
  boosts: (typeof pendingBoost)[] = [],
  alias = 'getBoosts'
) => {
  cy.intercept(
    {
      method: 'GET',
      pathname: '/api/v1/request/boost',
      query: { mediaId: String(mediaId) },
    },
    { body: boosts }
  ).as(alias);
};

const visitBoostRequests = () => {
  cy.intercept('GET', '/api/v1/movie/438148').as('getMovie');
  cy.visit('/requests?filter=all');
  cy.wait('@getRequests');
  cy.wait(['@getMovie', '@getBoosts']);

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

describe('Request Boosts', () => {
  let originalPermissions:
    | { url: string; body: { permissions: number; boostPermissions: number } }
    | undefined;

  const loginAsBoostUser = (boostPermissions: number) => {
    cy.request({ url: '/api/v1/user', qs: { q: Cypress.expose('USER_EMAIL') } })
      .its('body.results.0.id')
      .then((id) => {
        const url = `/api/v1/user/${id}/settings/permissions`;
        cy.request(url).then(({ body }) => {
          originalPermissions = { url, body };
          cy.request('POST', url, {
            permissions: requestPermissions,
            boostPermissions,
          })
            .its('body')
            .should('include', {
              permissions: requestPermissions,
              boostPermissions,
            });
        });
      });
    cy.loginAsUser();
    cy.request('/api/v1/auth/me')
      .its('body')
      .should('include', {
        email: Cypress.expose('USER_EMAIL'),
        permissions: requestPermissions,
        boostPermissions,
      });
  };

  beforeEach(() => {
    originalPermissions = undefined;
    cy.loginAsAdmin();
    cy.viewport(1280, 800);
  });

  afterEach(() => {
    if (originalPermissions) {
      cy.loginAsAdmin();
      cy.request('POST', originalPermissions.url, originalPermissions.body);
    }
  });

  it('lets a user submit a Boost for manager approval', () => {
    loginAsBoostUser(boostMovie);
    stubBoostRequests();
    stubBoosts();
    cy.intercept('POST', submitUrl, {
      statusCode: 201,
      body: pendingBoost,
    }).as('submitBoost');

    visitBoostRequests();
    cy.contains('button', /^Super Boost$/).should('not.exist');
    submitBoost('Boost', 'Boost will need approval from a request manager.');
    cy.wait('@submitBoost').its('request.body').should('deep.equal', {
      isSuperBoost: false,
    });
    cy.contains('Boost · Pending').should('be.visible');
    cy.contains('button', /^Boost$/).should('not.exist');
    cy.contains('button', /^Approve Boost$/).should('not.exist');
    cy.contains('button', /^Decline Boost$/).should('not.exist');
  });

  it('lets a manager decline a Boost from the pending boosts filter', () => {
    let declined = false;
    stubBoostRequests({ hasPendingBoost: () => !declined });
    stubBoosts([pendingBoost]);

    cy.intercept('PUT', reviewUrl, (req) => {
      declined = true;
      req.reply(declinedBoost);
    }).as('declineBoost');

    visitBoostRequests();
    cy.get('#filter').select('pendingboosts');
    cy.wait('@pendingBoosts');
    cy.contains('button', /^Approve Boost$/).should('be.enabled');
    cy.contains('button', /^Decline Boost$/).click();
    cy.wait('@declineBoost').its('request.body').should('deep.equal', {
      isSuperBoost: false,
      status: boostStatus.declined,
    });
    cy.wait('@pendingBoosts').its('response.body.results').should('be.empty');
    cy.contains('Minions: The Rise of Gru').should('not.exist');
  });

  it('lets a user resubmit a declined Boost', () => {
    loginAsBoostUser(boostMovie);
    stubBoostRequests();
    stubBoosts([declinedBoost]);
    cy.intercept('POST', submitUrl, pendingBoost).as('resubmitBoost');

    visitBoostRequests();
    cy.contains('Boost · Declined').should('be.visible');
    submitBoost('Boost', 'Boost will need approval from a request manager.');
    cy.wait('@resubmitBoost').its('request.body').should('deep.equal', {
      isSuperBoost: false,
    });
    cy.contains('Boost · Pending').should('be.visible');
    cy.contains('button', /^Boost$/).should('not.exist');
  });

  it('lets a manager approve a Boost and polls until it is applied', () => {
    stubBoostRequests();
    stubBoosts([pendingBoost]);
    cy.intercept('PUT', reviewUrl, approvedBoost).as('approveBoost');

    visitBoostRequests();
    cy.contains('button', /^Approve Boost$/).click();
    cy.wait('@approveBoost').its('request.body').should('deep.equal', {
      isSuperBoost: false,
      status: boostStatus.approved,
    });
    cy.contains('Boost · Approved').should('be.visible');

    stubBoosts([appliedBoost], 'getAppliedBoosts');
    cy.wait('@getAppliedBoosts', { requestTimeout: 10000 });
    cy.contains('Boosted').should('be.visible');
    cy.contains('button', /^Boost$/).should('not.exist');
  });

  it('auto-approves a 4K Super Boost upgrade and polls until it is applied', () => {
    stubBoostRequests({ is4k: true });
    stubBoosts([applied4kBoost]);
    cy.intercept('POST', submitUrl, approved4kSuperBoost).as(
      'submitSuperBoost'
    );

    visitBoostRequests();
    cy.contains('Boosted (4K)').should('be.visible');
    cy.contains('button', /^Boost \(4K\)$/).should('not.exist');
    submitBoost(
      'Super Boost (4K)',
      'Super Boost (4K) will be approved automatically.'
    );
    cy.wait('@submitSuperBoost').its('request.body').should('deep.equal', {
      isSuperBoost: true,
    });
    cy.contains('Super Boost (4K) · Approved').should('be.visible');

    stubBoosts([applied4kSuperBoost], 'getAppliedBoosts');
    cy.wait('@getAppliedBoosts', { requestTimeout: 10000 });
    cy.contains('Super Boosted (4K)').should('be.visible');
    cy.contains('button', /^Super Boost \(4K\)$/).should('not.exist');
  });

  it('lets a manager remove a 4K Super Boost', () => {
    stubBoostRequests({ is4k: true });
    stubBoosts([applied4kSuperBoost]);
    cy.intercept('DELETE', `/api/v1/request/boost/${boostId}?*`, {
      statusCode: 204,
    }).as('removeSuperBoost');

    visitBoostRequests();
    cy.contains('Super Boosted (4K)').should('be.visible');
    cy.contains('button', 'Remove Super Boost').as('removeButton').click();
    cy.get('@removeButton').contains('Are you sure?').should('be.visible');
    cy.get('@removeButton').click();
    cy.wait('@removeSuperBoost')
      .its('request.query.type')
      .should('eq', 'superBoost');
    cy.contains('Super Boosted (4K)').should('not.exist');
    cy.contains('button', /^Super Boost \(4K\)$/).should('be.enabled');
  });

  it('lets a user with the Super Boost grant resubmit a declined Super Boost', () => {
    loginAsBoostUser(superBoostMovie);
    stubBoostRequests();
    const declinedSuperBoost = {
      ...declinedBoost,
      isSuperBoost: true,
      canUpgrade: false,
    };
    stubBoosts([declinedSuperBoost]);
    cy.intercept('POST', submitUrl, {
      ...declinedSuperBoost,
      status: boostStatus.pending,
    }).as('resubmitSuperBoost');

    visitBoostRequests();
    cy.contains('Super Boost · Declined').should('be.visible');
    cy.contains('button', /^Boost$/).should('not.exist');
    submitBoost(
      'Super Boost',
      'Super Boost will need approval from a request manager.'
    );
    cy.wait('@resubmitSuperBoost').its('request.body').should('deep.equal', {
      isSuperBoost: true,
    });
    cy.contains('Super Boost · Pending').should('be.visible');
    cy.contains('button', /^Super Boost$/).should('not.exist');
  });

  it('does not allow an unlinked boost to be approved yet', () => {
    stubBoostRequests({ linked: false });
    stubBoosts([{ ...pendingBoost, waitingForItem: true }]);

    visitBoostRequests();
    cy.contains('Boost · Waiting for item').should('be.visible');
    cy.contains('button', /^Approve Boost$/).should('be.disabled');
    cy.contains('button', /^Decline Boost$/).should('be.enabled');
  });

  it('does not offer boosts to a user without the matching grant', () => {
    loginAsBoostUser(0);
    stubBoostRequests();
    stubBoosts();

    visitBoostRequests();
    cy.contains('button', /^Boost$/).should('not.exist');
    cy.contains('button', /^Super Boost$/).should('not.exist');
  });

  it('does not offer boosts for a request that is still pending approval', () => {
    stubBoostRequests({
      status: requestStatus.pending,
      availability: mediaStatus.pending,
    });
    stubBoosts();

    visitBoostRequests();
    cy.contains('button', /^Approve$/).should('be.enabled');
    cy.contains('button', /^Boost$/).should('not.exist');
    cy.contains('button', /^Super Boost$/).should('not.exist');
  });

  it('does not offer boosts for available media', () => {
    // Even before the request is marked completed, available media cannot be boosted.
    stubBoostRequests({ availability: mediaStatus.available });
    stubBoosts();

    visitBoostRequests();
    cy.contains('button', /^Boost$/).should('not.exist');
    cy.contains('button', /^Super Boost$/).should('not.exist');
  });
});
