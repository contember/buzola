import './setup-dom.js'
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { BuzolaRedirect, createPage } from '../define/create-page.js'
import { createMemoryNavigationAdapter } from '../engine/navigation-adapter.js'
import { buildRouteTree } from '../engine/route-tree.js'
import { Router } from '../engine/router.js'
import type { RouteConfig, StandardSchema } from '../engine/types.js'
import {
	BuzolaProvider,
	ErrorBoundary,
	Link,
	Outlet,
	useBlocker,
	useInvalidate,
	useNavigate,
	useNavigationState,
	useParams,
	useRoute,
	useRouter,
	useRouterState,
	useSearchParams,
} from '../react/index.js'

afterEach(cleanup)

// ─── Helpers ─────────────────────────────────────────────────────────────────

function createTestRouter(
	configs: RouteConfig[],
	initialURL = 'http://localhost/',
	options?: Partial<{ basePath: string; pageRegistry: Record<string, string>; persistentParams: () => Record<string, string> }>,
) {
	const routes = buildRouteTree(configs)
	const adapter = createMemoryNavigationAdapter({ initialURL })
	const router = new Router({ routes, adapter, ...options })
	return { router, adapter }
}

function renderWithRouter(
	ui: React.ReactNode,
	configs: RouteConfig[],
	initialURL = 'http://localhost/',
	options?: Partial<{ basePath: string; pageRegistry: Record<string, string>; persistentParams: () => Record<string, string> }>,
) {
	const { router, adapter } = createTestRouter(configs, initialURL, options)
	const result = render(<BuzolaProvider router={router}>{ui}</BuzolaProvider>)
	return { ...result, router, adapter }
}

/** Flush async intercept handler chain in the memory adapter */
async function flushNav() {
	await act(async () => {
		await new Promise(r => setTimeout(r, 0))
	})
}

function Home() {
	return <div>Home</div>
}

function About() {
	return <div>About</div>
}

function UserProfile() {
	const params = useParams<{ userId: string }>()
	return <div>User {params.userId}</div>
}

function Layout({ children }: { children?: React.ReactNode }) {
	return (
		<div>
			<header>Layout</header>
			<Outlet />
		</div>
	)
}

// ─── BuzolaProvider ──────────────────────────────────────────────────────────

describe('BuzolaProvider', () => {
	it('renders children', () => {
		const { getByText } = renderWithRouter(
			<div>Hello</div>,
			[{ path: '/', component: Home, isIndex: true }],
		)
		expect(getByText('Hello')).toBeTruthy()
	})

	it('provides router context so useRouter works', () => {
		function Child() {
			const router = useRouter()
			return <div>{router ? 'has-router' : 'no-router'}</div>
		}
		const { getByText } = renderWithRouter(
			<Child />,
			[{ path: '/', component: Home, isIndex: true }],
		)
		expect(getByText('has-router')).toBeTruthy()
	})

	it('re-renders on navigation', async () => {
		function PathDisplay() {
			const route = useRoute()
			return <div data-testid="path">{route.pathname}</div>
		}

		const { getByTestId, router } = renderWithRouter(
			<PathDisplay />,
			[
				{ path: '/', component: Home, isIndex: true },
				{ path: '/about', component: About },
			],
		)

		expect(getByTestId('path').textContent).toBe('/')

		router.navigate('/about')
		await flushNav()

		expect(getByTestId('path').textContent).toBe('/about')
	})

	it('renders default Outlet when no children provided', () => {
		const { router } = createTestRouter(
			[{ path: '/', component: Home, isIndex: true }],
		)
		const { getByText } = render(<BuzolaProvider router={router} />)
		expect(getByText('Home')).toBeTruthy()
	})

	it('wraps content with middleware', () => {
		function Middleware({ children }: { params: Record<string, string>; children: React.ReactNode }) {
			return <div data-testid="middleware">{children}</div>
		}
		const { router } = createTestRouter(
			[{ path: '/', component: Home, isIndex: true }],
		)
		const { getByTestId, getByText } = render(
			<BuzolaProvider router={router} middleware={Middleware} />,
		)
		expect(getByTestId('middleware')).toBeTruthy()
		expect(getByText('Home')).toBeTruthy()
	})

	it('passes merged params from all matches to middleware', () => {
		function UserPage() {
			return <div>User Page</div>
		}
		function Layout() {
			return <Outlet />
		}
		function Middleware({ params, children }: { params: Record<string, string>; children: React.ReactNode }) {
			return <div data-testid="params">{JSON.stringify(params)}{children}</div>
		}
		const { router } = createTestRouter(
			[{
				path: '/org/:orgId',
				component: Layout,
				isLayout: true,
				children: [{ path: '/user/:userId', component: UserPage }],
			}],
			'http://localhost/org/abc/user/123',
		)
		const { getByTestId } = render(
			<BuzolaProvider router={router} middleware={Middleware} />,
		)
		const paramsText = getByTestId('params').textContent!
		expect(paramsText).toContain('"orgId":"abc"')
		expect(paramsText).toContain('"userId":"123"')
	})

	it('passes matches array to middleware', () => {
		function Middleware({ matches, children }: { matches: unknown[]; children: React.ReactNode }) {
			return <div data-testid="count">{matches.length}{children}</div>
		}
		const { router } = createTestRouter(
			[{
				path: '/a',
				component: () => <Outlet />,
				isLayout: true,
				children: [{ path: '/b', component: () => <div>B</div> }],
			}],
			'http://localhost/a/b',
		)
		const { getByTestId } = render(
			<BuzolaProvider router={router} middleware={Middleware} />,
		)
		expect(getByTestId('count').textContent).toStartWith('2')
	})

	it('updates middleware params on navigation', async () => {
		function Page() {
			return <div>Page</div>
		}
		function Middleware({ params, children }: { params: Record<string, string>; children: React.ReactNode }) {
			return <div data-testid="mid-params">{params.id}{children}</div>
		}
		const { router } = createTestRouter(
			[
				{ path: '/:id', component: Page },
			],
			'http://localhost/first',
		)
		const { getByTestId } = render(
			<BuzolaProvider router={router} middleware={Middleware} />,
		)
		expect(getByTestId('mid-params').textContent).toStartWith('first')

		router.navigate('/second')
		await flushNav()
		expect(getByTestId('mid-params').textContent).toStartWith('second')
	})
})

// ─── useRouter ───────────────────────────────────────────────────────────────

describe('useRouter', () => {
	it('returns the router instance', () => {
		const { router } = createTestRouter([{ path: '/', component: Home, isIndex: true }])
		const { result } = renderHook(() => useRouter(), {
			wrapper: ({ children }) => <BuzolaProvider router={router}>{children}</BuzolaProvider>,
		})
		expect(result.current).toBe(router)
	})

	it('throws when used outside provider', () => {
		expect(() => {
			renderHook(() => useRouter())
		}).toThrow('useRouter must be used within a <BuzolaProvider>')
	})
})

// ─── useParams ───────────────────────────────────────────────────────────────

describe('useParams', () => {
	it('returns route params from context', () => {
		function ParamReader() {
			const params = useParams<{ userId: string }>()
			return <div data-testid="params">{params.userId}</div>
		}

		const { getByTestId } = renderWithRouter(
			<div />,
			[
				{
					path: '/',
					isLayout: true,
					children: [
						{ path: '/users/:userId', component: ParamReader },
					],
				},
			],
			'http://localhost/users/42',
		)

		// Params are on the RouteContext, but our ParamReader is a direct child, not rendered via Outlet.
		// We need to render via Outlet to get the params in context.
	})

	it('returns merged params via Outlet rendering', async () => {
		function ParamDisplay() {
			const params = useParams<{ userId: string }>()
			return <div data-testid="uid">{params.userId}</div>
		}

		const configs: RouteConfig[] = [
			{ path: '/users/:userId', component: ParamDisplay },
		]

		const { router } = createTestRouter(configs, 'http://localhost/users/42')
		const { getByTestId } = render(<BuzolaProvider router={router} />)

		expect(getByTestId('uid').textContent).toBe('42')
	})
})

// ─── useSearchParams ─────────────────────────────────────────────────────────

describe('useSearchParams', () => {
	it('unwraps single-value to string', () => {
		function SearchDisplay() {
			const sp = useSearchParams()
			return <div data-testid="sp">{JSON.stringify(sp)}</div>
		}

		const { getByTestId } = renderWithRouter(
			<SearchDisplay />,
			[{ path: '/', component: Home, isIndex: true }],
			'http://localhost/?foo=bar',
		)

		const parsed = JSON.parse(getByTestId('sp').textContent!)
		expect(parsed.foo).toBe('bar')
	})

	it('keeps multi-value as array', () => {
		function SearchDisplay() {
			const sp = useSearchParams()
			return <div data-testid="sp">{JSON.stringify(sp)}</div>
		}

		const { getByTestId } = renderWithRouter(
			<SearchDisplay />,
			[{ path: '/', component: Home, isIndex: true }],
			'http://localhost/?tag=a&tag=b',
		)

		const parsed = JSON.parse(getByTestId('sp').textContent!)
		expect(parsed.tag).toEqual(['a', 'b'])
	})

	it('validates with schema', () => {
		const schema: StandardSchema<{ q: string }> = {
			'~standard': {
				version: 1,
				vendor: 'test',
				validate: (value: unknown) => {
					const v = value as Record<string, unknown>
					if (typeof v.q === 'string') return { value: v as { q: string } }
					return { issues: [{ message: 'q is required' }] }
				},
			},
		}

		function SearchDisplay() {
			const sp = useSearchParams(schema)
			return <div data-testid="sp">{sp.q}</div>
		}

		const { getByTestId } = renderWithRouter(
			<SearchDisplay />,
			[{ path: '/', component: Home, isIndex: true }],
			'http://localhost/?q=hello',
		)

		expect(getByTestId('sp').textContent).toBe('hello')
	})

	it('throws on invalid schema', () => {
		const schema: StandardSchema<{ q: string }> = {
			'~standard': {
				version: 1,
				vendor: 'test',
				validate: () => ({ issues: [{ message: 'invalid' }] }),
			},
		}

		function SearchDisplay() {
			const sp = useSearchParams(schema)
			return <div>{sp.q}</div>
		}

		// Suppress console.error from error boundary
		const spy = spyOn(console, 'error').mockImplementation(() => {})
		expect(() => {
			renderWithRouter(
				<SearchDisplay />,
				[{ path: '/', component: Home, isIndex: true }],
			)
		}).toThrow('Search params validation failed')
		spy.mockRestore()
	})
})

// ─── useRoute ────────────────────────────────────────────────────────────────

describe('useRoute', () => {
	it('returns route info', () => {
		function RouteDisplay() {
			const route = useRoute()
			return (
				<div>
					<span data-testid="pathname">{route.pathname}</span>
					<span data-testid="depth">{route.depth}</span>
					<span data-testid="pending">{String(route.isPending)}</span>
					<span data-testid="matches">{route.matches.length}</span>
				</div>
			)
		}

		const { getByTestId } = renderWithRouter(
			<RouteDisplay />,
			[{ path: '/about', component: About }],
			'http://localhost/about',
		)

		expect(getByTestId('pathname').textContent).toBe('/about')
		expect(getByTestId('depth').textContent).toBe('0')
		expect(getByTestId('pending').textContent).toBe('false')
		expect(getByTestId('matches').textContent).toBe('1')
	})

	it('strips basePath from pathname', () => {
		function RouteDisplay() {
			const route = useRoute()
			return <div data-testid="pathname">{route.pathname}</div>
		}

		const { getByTestId } = renderWithRouter(
			<RouteDisplay />,
			[{ path: '/about', component: About }],
			'http://localhost/app/about',
			{ basePath: '/app' },
		)

		expect(getByTestId('pathname').textContent).toBe('/about')
	})
})

// ─── useRouterState / useNavigationState ─────────────────────────────────────

describe('useRouterState', () => {
	it('returns router state', () => {
		function StateDisplay() {
			const state = useRouterState()
			return <div data-testid="path">{state.location.pathname}</div>
		}

		const { getByTestId } = renderWithRouter(
			<StateDisplay />,
			[{ path: '/about', component: About }],
			'http://localhost/about',
		)

		expect(getByTestId('path').textContent).toBe('/about')
	})
})

describe('useNavigationState', () => {
	it('returns undefined when no state set', () => {
		function StateDisplay() {
			const navState = useNavigationState()
			return <div data-testid="ns">{navState === undefined ? 'none' : 'has'}</div>
		}

		const { getByTestId } = renderWithRouter(
			<StateDisplay />,
			[{ path: '/', component: Home, isIndex: true }],
		)

		expect(getByTestId('ns').textContent).toBe('none')
	})
})

// ─── useNavigate ─────────────────────────────────────────────────────────────

describe('useNavigate', () => {
	it('navigates to a page by ID', async () => {
		function NavButton() {
			const navigate = useNavigate()
			return <button onClick={() => navigate('about' as any)}>Go</button>
		}

		function PathDisplay() {
			const route = useRoute()
			return <div data-testid="path">{route.pathname}</div>
		}

		const { getByText, getByTestId, router } = renderWithRouter(
			<div>
				<NavButton />
				<PathDisplay />
			</div>,
			[
				{ path: '/', component: Home, isIndex: true },
				{ path: '/about', component: About },
			],
			'http://localhost/',
			{ pageRegistry: { about: '/about' } },
		)

		fireEvent.click(getByText('Go'))
		await flushNav()

		expect(getByTestId('path').textContent).toBe('/about')
	})
})

// ─── useInvalidate ───────────────────────────────────────────────────────────

describe('useInvalidate', () => {
	it('calls router.invalidateAll()', () => {
		function InvalidateButton() {
			const invalidate = useInvalidate()
			return <button onClick={invalidate}>Invalidate</button>
		}

		const { getByText, router } = renderWithRouter(
			<InvalidateButton />,
			[{ path: '/', component: Home, isIndex: true }],
		)

		const invalidateSpy = spyOn(router, 'invalidateAll')
		fireEvent.click(getByText('Invalidate'))

		expect(invalidateSpy).toHaveBeenCalledTimes(1)
		invalidateSpy.mockRestore()
	})
})

// ─── Page loaders ────────────────────────────────────────────────────────────

describe('Page loaders', () => {
	/** A loader suspends on mount, so the first render has to be awaited inside act() to commit. */
	async function renderRoutes(configs: RouteConfig[], url: string, pageRegistry?: Record<string, string>) {
		const { router, adapter } = createTestRouter(configs, url, pageRegistry ? { pageRegistry } : undefined)
		let container!: HTMLElement
		await act(async () => {
			container = render(
				<BuzolaProvider router={router}>
					<React.Suspense fallback={<div>loading</div>}>
						<Outlet />
					</React.Suspense>
				</BuzolaProvider>,
			).container
		})
		return { router, adapter, container }
	}

	function renderPage(page: { component: React.ComponentType }, url: string, pageRegistry?: Record<string, string>) {
		return renderRoutes([{ path: new URL(url).pathname, component: page.component }], url, pageRegistry)
	}

	it('re-runs the loader when navigating to the URL the page is already on', async () => {
		let loads = 0
		const page = createPage()
			.loader(async () => ({ n: ++loads }))
			.render(({ data }) => <div>{`loads:${data.n}`}</div>)

		const { router, container } = await renderPage(page, 'http://localhost/dashboard')
		await flushNav()
		expect(container.textContent).toBe('loads:1')

		await act(async () => {
			router.navigate('/dashboard')
		})
		await flushNav()

		expect(container.textContent).toBe('loads:2')
	})

	it('serves the previous data while the same-URL reload is in flight', async () => {
		let resolveSecond: ((value: { n: number }) => void) | undefined
		let loads = 0
		const page = createPage()
			.loader(async () => {
				loads++
				if (loads === 1) return { n: 1 }
				return new Promise<{ n: number }>(resolve => {
					resolveSecond = resolve
				})
			})
			.render(({ data }) => <div>{`loads:${data.n}`}</div>)

		const { router, container } = await renderPage(page, 'http://localhost/dashboard')
		await flushNav()

		await act(async () => {
			router.navigate('/dashboard')
		})
		await flushNav()

		// No Suspense fallback: the stale render stays up until the reload lands
		expect(container.textContent).toBe('loads:1')

		await act(async () => {
			resolveSecond?.({ n: 2 })
		})
		await flushNav()

		expect(container.textContent).toBe('loads:2')
	})

	it('keeps the shown data and exposes the error when a reload of the same URL fails', async () => {
		let loads = 0
		let invalidatePage: (() => void) | undefined
		let resolveThird: ((value: { n: number }) => void) | undefined
		const page = createPage()
			.loader(async () => {
				loads++
				if (loads === 2) throw new Error('reload failed')
				if (loads === 3) {
					return new Promise<{ n: number }>(resolve => {
						resolveThird = resolve
					})
				}
				return { n: loads }
			})
			.catch(() => <div>error page</div>)
			.render(({ data, invalidate, isLoading, reloadError }) => {
				invalidatePage = invalidate
				const suffix = reloadError instanceof Error ? ` error:${reloadError.message}` : ''
				return <div>{`loads:${data.n}${isLoading ? ' loading' : ''}${suffix}`}</div>
			})

		const { container } = await renderPage(page, 'http://localhost/dashboard')
		await flushNav()
		expect(container.textContent).toBe('loads:1')

		await act(async () => {
			invalidatePage?.()
		})
		await flushNav()
		expect(container.textContent).toBe('loads:1 error:reload failed')

		await act(async () => {
			invalidatePage?.()
		})
		// While the next reload runs, the error of the previous one is gone
		expect(container.textContent).toBe('loads:1 loading')

		await act(async () => {
			resolveThird?.({ n: 3 })
		})
		await flushNav()
		expect(container.textContent).toBe('loads:3')
	})

	it('shows the error page when the load for a changed query fails', async () => {
		const page = createPage()
			.loader(async ({ params }) => {
				if (params.q === 'broken') throw new Error('load failed')
				return { q: params.q ?? '' }
			})
			.catch(() => <div>error page</div>)
			.render(({ data }) => <div>{`q:${data.q}`}</div>)

		const { router, container } = await renderPage(page, 'http://localhost/search?q=ok')
		await flushNav()
		expect(container.textContent).toBe('q:ok')

		await act(async () => {
			router.navigate('/search?q=broken')
		})
		await flushNav()

		// The held data belongs to another query, so it must not stay on screen
		expect(container.textContent).toBe('error page')
	})

	it('ignores a loader redirect that targets the page it is already on', async () => {
		const warn = spyOn(console, 'warn').mockImplementation(() => {})
		try {
			let loads = 0
			const page = createPage()
				.loader(async () => {
					loads++
					return new BuzolaRedirect('dashboard')
				})
				.render(() => <div>never rendered</div>)

			const { router } = await renderPage(page, 'http://localhost/dashboard', { dashboard: '/dashboard' })
			await flushNav()

			// Without the guard the refused navigation would re-run the loader forever
			expect(loads).toBe(1)
			expect(warn).toHaveBeenCalled()
			expect(router.getState().location.pathname).toBe('/dashboard')
		} finally {
			warn.mockRestore()
		}
	})

	it('still follows a loader redirect to a different page', async () => {
		const page = createPage()
			.loader(async () => new BuzolaRedirect('about'))
			.render(() => <div>never rendered</div>)

		const { router } = await renderRoutes(
			[
				{ path: '/dashboard', component: page.component },
				{ path: '/about', component: About },
			],
			'http://localhost/dashboard',
			{ about: '/about' },
		)
		await flushNav()

		expect(router.getState().location.pathname).toBe('/about')
	})
})

// ─── Outlet ──────────────────────────────────────────────────────────────────

describe('Outlet', () => {
	it('renders component at current depth', () => {
		const configs: RouteConfig[] = [
			{ path: '/', component: Home, isIndex: true },
		]

		const { router } = createTestRouter(configs)
		const { getByText } = render(<BuzolaProvider router={router} />)
		expect(getByText('Home')).toBeTruthy()
	})

	it('shows default 404 when no match', () => {
		const configs: RouteConfig[] = [
			{ path: '/about', component: About },
		]

		const { router } = createTestRouter(configs, 'http://localhost/missing')
		const { container } = render(<BuzolaProvider router={router} />)
		expect(container.textContent).toContain('404')
	})

	it('shows custom notFound when no match', () => {
		const configs: RouteConfig[] = [
			{ path: '/about', component: About },
		]

		const { router } = createTestRouter(configs, 'http://localhost/missing')
		const { container } = render(
			<BuzolaProvider router={router}>
				<Outlet notFound={<div>Custom 404</div>} />
			</BuzolaProvider>,
		)
		expect(container.textContent).toBe('Custom 404')
	})

	it('renders nothing when notFound is null', () => {
		const configs: RouteConfig[] = [
			{ path: '/about', component: About },
		]

		const { router } = createTestRouter(configs, 'http://localhost/missing')
		const { container } = render(
			<BuzolaProvider router={router}>
				<Outlet notFound={null} />
			</BuzolaProvider>,
		)
		expect(container.textContent).toBe('')
	})

	it('skips componentless nodes', () => {
		const configs: RouteConfig[] = [
			{
				path: '/admin',
				isLayout: true,
				// No component: should be skipped
				children: [
					{ path: '/dashboard', component: () => <div>Dashboard</div> },
				],
			},
		]

		const { router } = createTestRouter(configs, 'http://localhost/admin/dashboard')
		const { getByText } = render(<BuzolaProvider router={router} />)
		expect(getByText('Dashboard')).toBeTruthy()
	})

	it('merges params across nested layouts', () => {
		function Inner() {
			const params = useParams<{ orgId: string; userId: string }>()
			return <div data-testid="params">{params.orgId}-{params.userId}</div>
		}

		const configs: RouteConfig[] = [
			{
				path: '/org/:orgId',
				component: Layout,
				isLayout: true,
				children: [
					{ path: '/users/:userId', component: Inner },
				],
			},
		]

		const { router } = createTestRouter(configs, 'http://localhost/org/acme/users/42')
		const { getByTestId } = render(<BuzolaProvider router={router} />)
		expect(getByTestId('params').textContent).toBe('acme-42')
	})

	it('renders nested layouts', () => {
		function OuterLayout() {
			return (
				<div>
					<div>Outer</div>
					<Outlet />
				</div>
			)
		}

		function InnerLayout() {
			return (
				<div>
					<div>Inner</div>
					<Outlet />
				</div>
			)
		}

		function Page() {
			return <div>Page Content</div>
		}

		const configs: RouteConfig[] = [
			{
				path: '/',
				component: OuterLayout,
				isLayout: true,
				children: [
					{
						path: '/section',
						component: InnerLayout,
						isLayout: true,
						children: [
							{ path: '/page', component: Page },
						],
					},
				],
			},
		]

		const { router } = createTestRouter(configs, 'http://localhost/section/page')
		const { getByText } = render(<BuzolaProvider router={router} />)
		expect(getByText('Outer')).toBeTruthy()
		expect(getByText('Inner')).toBeTruthy()
		expect(getByText('Page Content')).toBeTruthy()
	})
})

// ─── Outlet error fallback ───────────────────────────────────────────────────

describe('Outlet error fallback', () => {
	function ThrowingPage(): React.ReactNode {
		throw new Error('boom')
	}

	function UserOrThrow() {
		const params = useParams<{ userId: string }>()
		if (params.userId === 'broken') throw new Error('broken user')
		return <div>User {params.userId}</div>
	}

	it('uses the provider errorFallback in an Outlet without its own', () => {
		const configs: RouteConfig[] = [
			{ path: '/', component: Layout, isLayout: true, children: [{ path: '/page', component: ThrowingPage }] },
		]
		const { router } = createTestRouter(configs, 'http://localhost/page')
		const spy = spyOn(console, 'error').mockImplementation(() => {})
		const { container } = render(
			<BuzolaProvider router={router} errorFallback={(error) => <div>Provider fallback: {error.message}</div>} />,
		)
		spy.mockRestore()
		expect(container.textContent).toBe('LayoutProvider fallback: boom')
	})

	it('prefers the errorFallback of the Outlet over the provider one', () => {
		const configs: RouteConfig[] = [{ path: '/page', component: ThrowingPage }]
		const { router } = createTestRouter(configs, 'http://localhost/page')
		const spy = spyOn(console, 'error').mockImplementation(() => {})
		const { container } = render(
			<BuzolaProvider router={router} errorFallback={<div>Provider fallback</div>}>
				<Outlet errorFallback={<div>Outlet fallback</div>} />
			</BuzolaProvider>,
		)
		spy.mockRestore()
		expect(container.textContent).toBe('Outlet fallback')
	})

	it('announces the built-in fallback as an alert', () => {
		const configs: RouteConfig[] = [{ path: '/page', component: ThrowingPage }]
		const { router } = createTestRouter(configs, 'http://localhost/page')
		const spy = spyOn(console, 'error').mockImplementation(() => {})
		const { getByRole } = render(<BuzolaProvider router={router} />)
		spy.mockRestore()
		expect(getByRole('alert').textContent).toContain('Something went wrong while showing this page.')
	})

	it('recovers when navigating to the same route with other params', async () => {
		const configs: RouteConfig[] = [{ path: '/users/:userId', component: UserOrThrow }]
		const { router } = createTestRouter(configs, 'http://localhost/users/broken')
		const spy = spyOn(console, 'error').mockImplementation(() => {})
		const { container } = render(
			<BuzolaProvider router={router}>
				<Outlet errorFallback={<div>Crashed</div>} />
			</BuzolaProvider>,
		)
		spy.mockRestore()
		expect(container.textContent).toBe('Crashed')

		router.navigate('/users/2')
		await flushNav()

		expect(container.textContent).toBe('User 2')
	})

	it('recovers when navigating to the same route with other search params', async () => {
		function Product() {
			const { id } = useSearchParams<{ id: string }>()
			if (id === 'broken') throw new Error('broken product')
			return <div>Product {id}</div>
		}
		const configs: RouteConfig[] = [{ path: '/product', component: Product }]
		const { router } = createTestRouter(configs, 'http://localhost/product?id=broken')
		const spy = spyOn(console, 'error').mockImplementation(() => {})
		const { container } = render(
			<BuzolaProvider router={router}>
				<Outlet errorFallback={<div>Crashed</div>} />
			</BuzolaProvider>,
		)
		spy.mockRestore()
		expect(container.textContent).toBe('Crashed')

		router.navigate('/product?id=2')
		await flushNav()

		expect(container.textContent).toBe('Product 2')
	})

	it('renders nothing for an Outlet errorFallback of null, even with a provider one', () => {
		const configs: RouteConfig[] = [{ path: '/page', component: ThrowingPage }]
		const { router } = createTestRouter(configs, 'http://localhost/page')
		const spy = spyOn(console, 'error').mockImplementation(() => {})
		const { container } = render(
			<BuzolaProvider router={router} errorFallback={<div>Provider fallback</div>}>
				<Outlet errorFallback={null} />
			</BuzolaProvider>,
		)
		spy.mockRestore()
		expect(container.textContent).toBe('')
	})

	it('renders nothing for a provider errorFallback of null', () => {
		const configs: RouteConfig[] = [{ path: '/page', component: ThrowingPage }]
		const { router } = createTestRouter(configs, 'http://localhost/page')
		const spy = spyOn(console, 'error').mockImplementation(() => {})
		const { container } = render(<BuzolaProvider router={router} errorFallback={null} />)
		spy.mockRestore()
		expect(container.textContent).toBe('')
	})

	it('recovers when a param of a parent route changes', async () => {
		function OrgSettings() {
			const params = useParams<{ orgId: string }>()
			if (params.orgId === 'broken') throw new Error('broken org')
			return <div>Settings of {params.orgId}</div>
		}
		function OrgLayout() {
			return <Outlet errorFallback={<div>Crashed</div>} />
		}
		const configs: RouteConfig[] = [
			{ path: '/org/:orgId', component: OrgLayout, isLayout: true, children: [{ path: '/settings', component: OrgSettings }] },
		]
		const { router } = createTestRouter(configs, 'http://localhost/org/broken/settings')
		const spy = spyOn(console, 'error').mockImplementation(() => {})
		const { container } = render(<BuzolaProvider router={router} />)
		spy.mockRestore()
		expect(container.textContent).toBe('Crashed')

		router.navigate('/org/acme/settings')
		await flushNav()

		expect(container.textContent).toBe('Settings of acme')
	})
})

// ─── Link ────────────────────────────────────────────────────────────────────

describe('Link', () => {
	const configs: RouteConfig[] = [
		{ path: '/', component: Home, isIndex: true },
		{ path: '/about', component: About },
	]
	const registry = { home: '/', about: '/about' }

	it('renders correct href', () => {
		const { getByText } = renderWithRouter(
			<Link to={'about' as any}>Go</Link>,
			configs,
			'http://localhost/',
			{ pageRegistry: registry },
		)

		const anchor = getByText('Go') as HTMLAnchorElement
		expect(anchor.getAttribute('href')).toBe('/about')
	})

	it('sets data-active on exact match', () => {
		const { getByText } = renderWithRouter(
			<Link to={'about' as any}>Go</Link>,
			configs,
			'http://localhost/about',
			{ pageRegistry: registry },
		)

		const anchor = getByText('Go')
		expect(anchor.hasAttribute('data-active')).toBe(true)
	})

	it('does not set data-active when not matching', () => {
		const { getByText } = renderWithRouter(
			<Link to={'about' as any}>Go</Link>,
			configs,
			'http://localhost/',
			{ pageRegistry: registry },
		)

		const anchor = getByText('Go')
		expect(anchor.hasAttribute('data-active')).toBe(false)
	})

	it('sets data-active on prefix match when activeExact=false', () => {
		const sectionConfigs: RouteConfig[] = [
			{ path: '/docs', component: Home },
			{ path: '/docs/intro', component: About },
		]
		const sectionRegistry = { docs: '/docs', docsIntro: '/docs/intro' }

		const { getByText } = renderWithRouter(
			<Link to={'docs' as any} activeExact={false}>Docs</Link>,
			sectionConfigs,
			'http://localhost/docs/intro',
			{ pageRegistry: sectionRegistry },
		)

		const anchor = getByText('Docs')
		expect(anchor.hasAttribute('data-active')).toBe(true)
	})

	it('ignores clicks with modifier keys', () => {
		const navigateSpy = mock()

		function TestLink() {
			const router = useRouter()
			spyOn(router, 'navigateToPage').mockImplementation(navigateSpy)
			return <Link to={'about' as any} replace>Go</Link>
		}

		const { getByText } = renderWithRouter(
			<TestLink />,
			configs,
			'http://localhost/',
			{ pageRegistry: registry },
		)

		const anchor = getByText('Go')
		fireEvent.click(anchor, { metaKey: true })

		expect(navigateSpy).not.toHaveBeenCalled()
	})

	it('uses programmatic navigation for replace', async () => {
		function TestLink() {
			return <Link to={'about' as any} replace>Go</Link>
		}

		const { getByText, router } = renderWithRouter(
			<TestLink />,
			configs,
			'http://localhost/',
			{ pageRegistry: registry },
		)

		const navigateSpy = spyOn(router, 'navigateToPage')
		fireEvent.click(getByText('Go'))

		expect(navigateSpy).toHaveBeenCalled()
		navigateSpy.mockRestore()
	})

	it('renders child element with asChild', () => {
		const { container } = renderWithRouter(
			<Link to={'about' as any} asChild>
				<button type="button">Go</button>
			</Link>,
			configs,
			'http://localhost/',
			{ pageRegistry: registry },
		)

		// Should render a <button>, not an <a>
		const button = container.querySelector('button')!
		expect(button).toBeTruthy()
		expect(button.getAttribute('href')).toBe('/about')
		expect(container.querySelector('a')).toBeNull()
	})

	it('sets data-active on asChild element', () => {
		const { container } = renderWithRouter(
			<Link to={'about' as any} asChild>
				<button type="button">Go</button>
			</Link>,
			configs,
			'http://localhost/about',
			{ pageRegistry: registry },
		)

		const button = container.querySelector('button')!
		expect(button.hasAttribute('data-active')).toBe(true)
	})

	it('uses programmatic navigation for state', () => {
		function TestLink() {
			return <Link to={'about' as any} state={{ from: 'test' }}>Go</Link>
		}

		const { getByText, router } = renderWithRouter(
			<TestLink />,
			configs,
			'http://localhost/',
			{ pageRegistry: registry },
		)

		const navigateSpy = spyOn(router, 'navigateToPage')
		fireEvent.click(getByText('Go'))

		expect(navigateSpy).toHaveBeenCalledWith(
			'about',
			undefined,
			expect.objectContaining({ state: { from: 'test' } }),
		)
		navigateSpy.mockRestore()
	})
})

// ─── useBlocker ──────────────────────────────────────────────────────────────

describe('useBlocker', () => {
	const configs: RouteConfig[] = [
		{ path: '/', component: Home, isIndex: true },
		{ path: '/about', component: About },
	]

	it('is idle initially', () => {
		const { router } = createTestRouter(configs)
		const { result } = renderHook(() => useBlocker(true), {
			wrapper: ({ children }) => <BuzolaProvider router={router}>{children}</BuzolaProvider>,
		})

		expect(result.current.state).toBe('idle')
	})

	it('blocks navigation', async () => {
		function BlockerComponent() {
			const blocker = useBlocker(true)
			const route = useRoute()
			return (
				<div>
					<div data-testid="state">{blocker.state}</div>
					<div data-testid="path">{route.pathname}</div>
					<button data-testid="proceed" onClick={blocker.proceed}>Proceed</button>
					<button data-testid="reset" onClick={blocker.reset}>Reset</button>
				</div>
			)
		}

		const { getByTestId, router } = renderWithRouter(
			<BlockerComponent />,
			configs,
		)

		expect(getByTestId('state').textContent).toBe('idle')

		// Try to navigate: should be blocked
		router.navigate('/about')
		await flushNav()

		expect(getByTestId('state').textContent).toBe('blocked')
		expect(getByTestId('path').textContent).toBe('/')
	})

	it('proceed() allows blocked navigation', async () => {
		function BlockerComponent() {
			const blocker = useBlocker(true)
			const route = useRoute()
			return (
				<div>
					<div data-testid="state">{blocker.state}</div>
					<div data-testid="path">{route.pathname}</div>
					<button data-testid="proceed" onClick={blocker.proceed}>Proceed</button>
				</div>
			)
		}

		const { getByTestId, router } = renderWithRouter(
			<BlockerComponent />,
			configs,
		)

		router.navigate('/about')
		await flushNav()

		expect(getByTestId('state').textContent).toBe('blocked')

		// Proceed with navigation
		fireEvent.click(getByTestId('proceed'))
		await flushNav()

		expect(getByTestId('state').textContent).toBe('idle')
		expect(getByTestId('path').textContent).toBe('/about')
	})

	it('reset() cancels blocked navigation', async () => {
		function BlockerComponent() {
			const blocker = useBlocker(true)
			const route = useRoute()
			return (
				<div>
					<div data-testid="state">{blocker.state}</div>
					<div data-testid="path">{route.pathname}</div>
					<button data-testid="reset" onClick={blocker.reset}>Reset</button>
				</div>
			)
		}

		const { getByTestId, router } = renderWithRouter(
			<BlockerComponent />,
			configs,
		)

		router.navigate('/about')
		await flushNav()

		expect(getByTestId('state').textContent).toBe('blocked')

		// Cancel navigation
		fireEvent.click(getByTestId('reset'))
		await flushNav()

		expect(getByTestId('state').textContent).toBe('idle')
		expect(getByTestId('path').textContent).toBe('/')
	})

	it('does not block when disabled', async () => {
		function NonBlocker() {
			const blocker = useBlocker(false)
			const route = useRoute()
			return (
				<div>
					<div data-testid="state">{blocker.state}</div>
					<div data-testid="path">{route.pathname}</div>
				</div>
			)
		}

		const { getByTestId, router } = renderWithRouter(
			<NonBlocker />,
			configs,
		)

		router.navigate('/about')
		await flushNav()

		expect(getByTestId('state').textContent).toBe('idle')
		expect(getByTestId('path').textContent).toBe('/about')
	})
})

// ─── ErrorBoundary ───────────────────────────────────────────────────────────

describe('ErrorBoundary', () => {
	it('renders children when no error', () => {
		const { getByText } = render(
			<ErrorBoundary>
				<div>OK</div>
			</ErrorBoundary>,
		)
		expect(getByText('OK')).toBeTruthy()
	})

	it('catches errors and shows default fallback', () => {
		function Throw(): React.ReactNode {
			throw new Error('boom')
		}

		const spy = spyOn(console, 'error').mockImplementation(() => {})
		const { container } = render(
			<ErrorBoundary>
				<Throw />
			</ErrorBoundary>,
		)

		expect(container.textContent).toContain('Route error: boom')
		spy.mockRestore()
	})

	it('renders custom ReactNode fallback', () => {
		function Throw(): React.ReactNode {
			throw new Error('boom')
		}

		const spy = spyOn(console, 'error').mockImplementation(() => {})
		const { getByText } = render(
			<ErrorBoundary fallback={<div>Custom Error</div>}>
				<Throw />
			</ErrorBoundary>,
		)

		expect(getByText('Custom Error')).toBeTruthy()
		spy.mockRestore()
	})

	it('renders function fallback with error', () => {
		function Throw(): React.ReactNode {
			throw new Error('kaboom')
		}

		const spy = spyOn(console, 'error').mockImplementation(() => {})
		const { getByText } = render(
			<ErrorBoundary fallback={(err) => <div>Error: {err.message}</div>}>
				<Throw />
			</ErrorBoundary>,
		)

		expect(getByText('Error: kaboom')).toBeTruthy()
		spy.mockRestore()
	})

	it('resets on resetKey change', () => {
		function MaybeThrow({ shouldThrow }: { shouldThrow: boolean }) {
			if (shouldThrow) throw new Error('boom')
			return <div>OK</div>
		}

		const spy = spyOn(console, 'error').mockImplementation(() => {})

		const { rerender, getByText, container } = render(
			<ErrorBoundary resetKey="a">
				<MaybeThrow shouldThrow={true} />
			</ErrorBoundary>,
		)

		expect(container.textContent).toContain('Route error: boom')

		// Change resetKey and stop throwing: should reset
		rerender(
			<ErrorBoundary resetKey="b">
				<MaybeThrow shouldThrow={false} />
			</ErrorBoundary>,
		)

		expect(getByText('OK')).toBeTruthy()
		spy.mockRestore()
	})
})

// ─── BuzolaProvider shouldIntercept ──────────────────────────────────────────

describe('BuzolaProvider shouldIntercept', () => {
	/* The provider builds its router on the browser adapter, so stand in for the slice of the
	   Navigation API it uses and raise navigate events by hand. */
	interface FakeNavigateEvent {
		destination: { url: string }
		canIntercept: boolean
		navigationType: 'push'
		userInitiated: boolean
		intercept: () => void
	}

	function withNavigation() {
		const listeners = new Set<(event: FakeNavigateEvent) => void>()
		Object.defineProperty(window, 'navigation', {
			value: {
				currentEntry: { url: 'http://localhost/', getState: () => undefined },
				addEventListener: (type: string, listener: (event: FakeNavigateEvent) => void) => listeners.add(listener),
				removeEventListener: (type: string, listener: (event: FakeNavigateEvent) => void) => listeners.delete(listener),
			},
			writable: true,
			configurable: true,
		})
		return function push(url: string) {
			const intercept = mock(() => {})
			for (const listener of listeners) {
				listener({ destination: { url }, canIntercept: true, navigationType: 'push', userInitiated: true, intercept })
			}
			return intercept
		}
	}

	afterEach(() => {
		Reflect.deleteProperty(window, 'navigation')
	})

	const routes = buildRouteTree([
		{ path: '/', component: Home, isIndex: true },
		{ path: '/about', component: About },
	])

	it('lets the browser take a navigation the prop declines', () => {
		const push = withNavigation()
		render(<BuzolaProvider routes={routes} shouldIntercept={() => false} />)

		expect(push('http://localhost/about')).not.toHaveBeenCalled()
	})

	it('consults the prop from the latest render', () => {
		const push = withNavigation()
		const { rerender } = render(<BuzolaProvider routes={routes} shouldIntercept={() => true} />)

		rerender(<BuzolaProvider routes={routes} shouldIntercept={() => false} />)

		expect(push('http://localhost/about')).not.toHaveBeenCalled()
	})

	it('intercepts as before without the prop', () => {
		const push = withNavigation()
		render(<BuzolaProvider routes={routes} />)

		expect(push('http://localhost/about')).toHaveBeenCalledTimes(1)
	})
})

describe('BuzolaProvider scrollContainer', () => {
	/* The provider builds its router on the browser adapter, so stand in for the slice of the Navigation API it uses. */
	interface FakeNavigateEvent {
		destination: { url: string }
		canIntercept: boolean
		navigationType: 'push'
		userInitiated: boolean
		intercept: (options: { handler: () => Promise<void> }) => void
	}

	function withNavigation() {
		const listeners = new Set<(event: FakeNavigateEvent) => void>()
		Object.defineProperty(window, 'navigation', {
			value: {
				currentEntry: { url: 'http://localhost/', key: 'a', getState: () => undefined },
				addEventListener: (type: string, listener: (event: FakeNavigateEvent) => void) => listeners.add(listener),
				removeEventListener: (type: string, listener: (event: FakeNavigateEvent) => void) => listeners.delete(listener),
			},
			writable: true,
			configurable: true,
		})
		return function push(url: string) {
			for (const listener of listeners) {
				listener({
					destination: { url },
					canIntercept: true,
					navigationType: 'push',
					userInitiated: true,
					intercept: options => void options.handler(),
				})
			}
		}
	}

	afterEach(() => {
		Reflect.deleteProperty(window, 'navigation')
		window.history.scrollRestoration = 'auto'
	})

	const routes = buildRouteTree([
		{ path: '/', component: Home, isIndex: true },
		{ path: '/about', component: About },
	])

	it('resets the container a ref points at on a push', async () => {
		const push = withNavigation()
		const scrollTo = mock((_options: ScrollToOptions) => {})
		const ref = { current: { scrollTop: 300, scrollLeft: 0, scrollTo } }
		render(<BuzolaProvider routes={routes} scrollContainer={ref} />)
		expect(window.history.scrollRestoration).toBe('manual')

		await act(async () => push('http://localhost/about'))

		expect(scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' })
	})

	it('leaves scroll restoration to the browser without the prop', () => {
		withNavigation()
		render(<BuzolaProvider routes={routes} />)

		expect(window.history.scrollRestoration).toBe('auto')
	})
})

// ─── BuzolaProvider without the Navigation API ───────────────────────────────

describe('BuzolaProvider without the Navigation API', () => {
	/* happy-dom has no window.navigation, so these run as an unsupported browser does. */
	const routes = buildRouteTree([
		{ path: '/', component: Home, isIndex: true },
	])

	it('explains instead of rendering a blank page', () => {
		const { container, queryByText } = render(<BuzolaProvider routes={routes} />)

		expect(container.textContent).toContain('This browser is not supported')
		expect(queryByText('Home')).toBeNull()
	})

	it('renders the notice the app passes instead', () => {
		function Middleware({ children }: { children: React.ReactNode }) {
			return <div>Middleware {children}</div>
		}
		const { container } = render(
			<BuzolaProvider routes={routes} middleware={Middleware} unsupportedBrowser={<h1>Update your browser</h1>}>
				<div>App</div>
			</BuzolaProvider>,
		)

		expect(container.innerHTML).toBe('<h1>Update your browser</h1>')
	})

	it('renders nothing when given null', () => {
		const { container } = render(<BuzolaProvider routes={routes} unsupportedBrowser={null} />)

		expect(container.innerHTML).toBe('')
	})

	it('leaves a render outside a browser to the router, which throws there', () => {
		const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')!
		Reflect.deleteProperty(globalThis, 'window')
		try {
			expect(() => renderToString(<BuzolaProvider routes={routes} />)).toThrow('Navigation API is not available')
		} finally {
			Object.defineProperty(globalThis, 'window', descriptor)
		}
	})

	it('renders a router passed in, which brought its own adapter', () => {
		const { router } = createTestRouter([{ path: '/', component: Home, isIndex: true }])
		const { getByText } = render(<BuzolaProvider router={router} />)

		expect(getByText('Home')).toBeTruthy()
	})
})
