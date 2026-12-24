import './setup-dom.js'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, mock } from 'bun:test'
import React from 'react'
import { lazyRoute } from '../define/lazy-route.js'
import { createMemoryNavigationAdapter } from '../engine/navigation-adapter.js'
import { buildRouteTree } from '../engine/route-tree.js'
import { Router } from '../engine/router.js'
import { BuzolaProvider, Outlet } from '../react/index.js'

afterEach(cleanup)

function About() {
	return <div>About</div>
}

/** Resolves a task later, the way a browser resolves `import()` even for a module it has already loaded. */
function loadAfterATask(): Promise<{ default: typeof About }> {
	return new Promise(resolve => setTimeout(() => resolve({ default: About }), 0))
}

/** Lets the load settle and React render what it unblocked. */
async function settle(route: { preload: () => Promise<unknown> }) {
	await act(async () => {
		await route.preload().catch(() => {})
		await new Promise(resolve => setTimeout(resolve, 0))
	})
}

async function renderRoute(component: React.ComponentType<Record<string, never>>) {
	const fallbacks: string[] = []
	function Fallback() {
		React.useLayoutEffect(() => {
			fallbacks.push('shown')
		}, [])
		return null
	}
	const routes = buildRouteTree([{ path: '/', component, isIndex: true }])
	const router = new Router({ routes, adapter: createMemoryNavigationAdapter({ initialURL: 'http://localhost/' }) })
	// An awaited act: React parks a `use()` suspension made inside a synchronous one and never retries it.
	const { container } = await act(async () =>
		render(
			<BuzolaProvider router={router}>
				<Outlet fallback={<Fallback />} errorFallback={error => <div>Failed: {error.message}</div>} />
			</BuzolaProvider>,
		)
	)
	return { container, fallbacks }
}

describe('lazyRoute', () => {
	it('renders a preloaded route in its first commit, without the fallback', async () => {
		const route = lazyRoute(loadAfterATask)
		await route.preload()

		const { container, fallbacks } = await renderRoute(route.component)

		expect(container.textContent).toBe('About')
		expect(fallbacks).toEqual([])
	})

	it('suspends until a route that was not preloaded loads', async () => {
		const route = lazyRoute(loadAfterATask)

		const { container, fallbacks } = await renderRoute(route.component)
		expect(fallbacks).toEqual(['shown'])

		await settle(route)
		expect(container.textContent).toBe('About')
	})

	it('shares one request between preload and render', async () => {
		const load = mock(loadAfterATask)
		const route = lazyRoute(load)

		route.preload()
		const { container } = await renderRoute(route.component)
		await settle(route)

		expect(container.textContent).toBe('About')
		expect(load).toHaveBeenCalledTimes(1)
	})

	it('a preload that failed is downloaded again by the next render, which then renders the route', async () => {
		const load = mock(() => Promise.reject(new Error('network dropped')))
		const route = lazyRoute(load)
		await route.preload().catch(() => {})
		load.mockImplementation(loadAfterATask)

		const { container } = await renderRoute(route.component)
		await act(() => new Promise(resolve => setTimeout(resolve, 0)))

		expect(container.textContent).toBe('About')
		expect(load).toHaveBeenCalledTimes(2)
	})

	it('a render after a failed preload whose own download fails too shows the error, asking once', async () => {
		const load = mock(() => Promise.reject(new Error('network dropped')))
		const route = lazyRoute(load)
		await route.preload().catch(() => {})

		const { container } = await renderRoute(route.component)
		await act(() => new Promise(resolve => setTimeout(resolve, 0)))

		expect(container.textContent).toBe('Failed: network dropped')
		expect(load).toHaveBeenCalledTimes(2)
	})

	it('a failed load reaches the error boundary without asking again, and the next preload asks again', async () => {
		const load = mock(() => Promise.reject(new Error('chunk missing')))
		const route = lazyRoute(load)

		const { container } = await renderRoute(route.component)
		await act(() => new Promise(resolve => setTimeout(resolve, 0)))
		expect(container.textContent).toBe('Failed: chunk missing')

		expect(load).toHaveBeenCalledTimes(1)

		load.mockImplementation(loadAfterATask)
		expect(await route.preload()).toBe(About)
		expect(load).toHaveBeenCalledTimes(2)
	})
})

describe('lazyRoute on navigation', () => {
	/** A later task, so a failure arrives after the render that waits on it, like one from the network. */
	function failAfterATask(): Promise<{ default: typeof About }> {
		return new Promise((_, reject) => setTimeout(() => reject(new Error('network dropped')), 0))
	}

	async function renderApp(route: ReturnType<typeof lazyRoute>, initialURL = 'http://localhost/') {
		const routes = buildRouteTree([
			{ path: '/', component: () => <div>Home</div>, isIndex: true },
			{ path: '/about', component: route.component, preload: route.preload },
		])
		const router = new Router({ routes, adapter: createMemoryNavigationAdapter({ initialURL }) })
		const app = () => (
			<BuzolaProvider router={router}>
				<Outlet fallback={<div>Loading</div>} errorFallback={error => <div>Failed: {error.message}</div>} />
			</BuzolaProvider>
		)
		const { container, rerender } = await act(async () => render(app()))
		await act(tasks)
		return { router, container, rerender: () => act(async () => rerender(app())) }
	}

	/** Lets the load settle and React render what it unblocked. */
	async function tasks() {
		for (let i = 0; i < 3; i++) await new Promise(resolve => setTimeout(resolve, 0))
	}

	async function go(navigate: () => void) {
		await act(async () => navigate())
		await act(tasks)
	}

	it('a route whose download failed is downloaded again by the next navigation to it', async () => {
		const load = mock(failAfterATask)
		const { router, container } = await renderApp(lazyRoute(load))
		await go(() => router.navigate('/about'))
		expect(container.textContent).toBe('Failed: network dropped')
		await go(() => router.navigate('/'))
		load.mockImplementation(loadAfterATask)

		await go(() => router.navigate('/about'))

		expect(container.textContent).toBe('About')
		expect(load).toHaveBeenCalledTimes(2)
	})

	it('a route whose download failed is downloaded again when going back to it', async () => {
		const load = mock(failAfterATask)
		const { router, container } = await renderApp(lazyRoute(load), 'http://localhost/about')
		expect(container.textContent).toBe('Failed: network dropped')
		await go(() => router.navigate('/'))
		load.mockImplementation(loadAfterATask)

		await go(() => router.back())

		expect(container.textContent).toBe('About')
		expect(load).toHaveBeenCalledTimes(2)
	})

	it('a route that keeps failing is asked once per navigation, however often it renders', async () => {
		const load = mock(failAfterATask)
		const { router, container, rerender } = await renderApp(lazyRoute(load))

		await go(() => router.navigate('/about'))
		await rerender()
		await rerender()
		expect(load).toHaveBeenCalledTimes(1)

		await go(() => router.navigate('/about?tab=1'))
		await rerender()
		expect(container.textContent).toBe('Failed: network dropped')
		expect(load).toHaveBeenCalledTimes(2)
	})

	it('a query navigation keeps a loaded route on screen without asking again', async () => {
		const load = mock(loadAfterATask)
		const { router, container } = await renderApp(lazyRoute(load), 'http://localhost/about')

		await act(async () => router.navigate('/about?tab=1'))

		expect(container.textContent).toBe('About')
		expect(load).toHaveBeenCalledTimes(1)
	})
})
