export type State = { readonly count: number };
export type Command = { type: "press" };

export function initialState(): State {
	return { count: 0 };
}

export function apply(state: State, command: Command): State {
	switch (command.type) {
		case "press":
			return { count: state.count + 1 };
	}
}
