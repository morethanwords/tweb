/**
 * A stand-in for a module none of which a test needs: its default export answers every member with a mock that
 * returns nothing, but for those a test assigns to it. `vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'))`
 */
export default new Proxy(Object.create(null), {get: (assigned, member) => assigned[member] ?? vi.fn()});
