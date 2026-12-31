const submitUrl = '/api/v1/request/101/boost';
const reviewUrl = '/api/v1/request/boost/401/status';

// Boost API statuses: pending = 1, approved = 2, declined = 3, applied = 4.
const pendingBoost = {
  id: 401,
  requestId: 101,
  is4k: false,
  isSuperBoost: false,
  status: 1,
  waitingForItem: false,
  canUpgrade: true,
};

const stubRequests = (requests) => {
  cy.intercept('GET', '/api/v1/request?*', requests).as('getRequests');
  cy.intercept(
    'GET',
    `/api/v1/request/${requests.results[0].id}`,
    requests.results[0]
  ).as('getRequest');
};

const visitBoostRequests = (boosts: (typeof pendingBoost)[] = []) => {
  cy.fixture('requests.json').then((fixture) => {
    const requests = Cypress._.cloneDeep(fixture);
    requests.results = requests.results.slice(0, 1);
    requests.pageInfo.results = 1;
    // Make the fixture eligible for boost approval.
    requests.results[0].media.serviceId = 0;
    requests.results[0].media.externalServiceId = 50;

    stubRequests(requests);
  });
  cy.intercept('GET', '/api/v1/request/boost?mediaId=201', {
    body: boosts,
  }).as('getBoosts');

  cy.visit('/requests?filter=all');
  cy.wait('@getRequests');
  cy.wait(['@getMovie', '@getBoosts']);
  cy.contains('Minions: The Rise of Gru').should('be.visible');
};

describe('Request Boosts', () => {
  beforeEach(() => {
    cy.loginAsAdmin();
    cy.viewport(1280, 800);

    cy.intercept('GET', '/api/v1/movie/*').as('getMovie');
    cy.intercept('GET', '/api/v1/tv/*').as('getTv');
  });

  it('lets a manager submit a Boost', () => {
    cy.intercept('POST', submitUrl, {
      statusCode: 201,
      body: { ...pendingBoost, status: 2 },
    }).as('submitBoost');

    visitBoostRequests();
    cy.contains('button', /^Boost$/).click();
    cy.get('[data-testid=modal-title]').should('contain', 'Boost');
    cy.contains('Boost will be approved automatically.');
    cy.get('[data-testid=modal-ok-button]').click();

    cy.wait('@submitBoost').its('request.body').should('deep.equal', {
      isSuperBoost: false,
    });
    cy.contains('Boost · Approved').should('be.visible');
    cy.contains('button', /^Boost$/).should('not.exist');
  });

  it('lets a manager boost a partially available series with a completed request', () => {
    cy.fixture('requests.json').then((fixture) => {
      const requests = Cypress._.cloneDeep(fixture);
      requests.results = requests.results.filter(
        (request) => request.id === 103
      );
      requests.pageInfo.results = 1;
      const request = requests.results[0];
      request.status = 5; // Completed request
      request.seasons[0].status = 5;
      request.media.status = 4; // Partially available series
      request.media.serviceId = 0;
      request.media.externalServiceId = 70;

      stubRequests(requests);
    });
    cy.intercept('GET', '/api/v1/request/boost?mediaId=203', {
      body: [],
    }).as('getBoosts');
    cy.intercept('POST', '/api/v1/request/103/boost', {
      statusCode: 201,
      body: { ...pendingBoost, requestId: 103, status: 2 },
    }).as('submitBoost');

    cy.visit('/requests?filter=all');
    cy.wait('@getRequests');
    cy.wait(['@getTv', '@getBoosts']);
    cy.contains('Stranger Things').should('be.visible');
    cy.contains('Partially Available').should('be.visible');
    cy.contains('button', /^Super Boost$/).should('be.visible');
    cy.contains('button', /^Boost$/).click();
    cy.get('[data-testid=modal-ok-button]').click();

    cy.wait('@submitBoost').its('request.body').should('deep.equal', {
      isSuperBoost: false,
    });
    cy.contains('Boost · Approved').should('be.visible');
  });

  it('lets a manager approve a pending Boost', () => {
    cy.intercept('PUT', reviewUrl, {
      body: { ...pendingBoost, status: 2 },
    }).as('approveBoost');

    visitBoostRequests([pendingBoost]);
    cy.contains('Boost · Pending').should('be.visible');
    cy.contains('button', /^Approve Boost$/).click();

    cy.wait('@approveBoost').its('request.body').should('deep.equal', {
      isSuperBoost: false,
      status: 2,
    });
    cy.contains('Boost · Approved').should('be.visible');
    cy.contains('button', /^Approve Boost$/).should('not.exist');
  });

  it('lets a manager decline a pending Boost', () => {
    cy.intercept('PUT', reviewUrl, {
      body: { ...pendingBoost, status: 3 },
    }).as('declineBoost');

    visitBoostRequests([pendingBoost]);
    cy.contains('Boost · Pending').should('be.visible');
    cy.contains('button', /^Decline Boost$/).click();

    cy.wait('@declineBoost').its('request.body').should('deep.equal', {
      isSuperBoost: false,
      status: 3,
    });
    cy.contains('Boost · Declined').should('be.visible');
    cy.contains('button', /^Approve Boost$/).should('not.exist');
  });

  it('lets a manager upgrade an applied Boost to a Super Boost', () => {
    cy.intercept('POST', submitUrl, {
      body: {
        ...pendingBoost,
        status: 2,
        isSuperBoost: true,
        canUpgrade: false,
      },
    }).as('submitSuperBoost');

    visitBoostRequests([{ ...pendingBoost, status: 4 }]);
    cy.contains('Boosted').should('be.visible');
    cy.contains('button', /^Super Boost$/).click();
    cy.get('[data-testid=modal-title]').should('contain', 'Super Boost');
    cy.get('[data-testid=modal-ok-button]').click();

    cy.wait('@submitSuperBoost').its('request.body').should('deep.equal', {
      isSuperBoost: true,
    });
    cy.contains('Super Boost · Approved').should('be.visible');
    cy.contains('button', /^Super Boost$/).should('not.exist');
  });
});
