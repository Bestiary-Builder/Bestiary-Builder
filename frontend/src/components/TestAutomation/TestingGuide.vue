<template>
	<details>
		<summary>How does testing work?</summary>
		<ul>
			<li>
				<b>Caster:</b> it automatically selects the current creature or character as the Caster of the automation. Anywhere
				else, a test monster does. It starts against a few example monsters, and you can add more with <b>Add combatant</b>.
			</li>
			<li>
				<b>Running:</b> pick who the automation targets and then press <b>Run</b>. You can add arguments by typing the same arguments you would use in Discord, such as <code>adv -dc 15</code>.
			</li>
			<li>
				<b>Turns and effects:</b> press <b>Next turn</b> to see effects count down and end. Select a combatant in the list to
				see its effects, use their buttons, or modify its HP.
			</li>
			<li>
				<b>Starting over:</b> <b>Undo</b> takes back the last change to the combat, and <b>New combat</b> starts things over.
			</li>
			<li>
				<b>This is not real Avrae:</b> the combat is not saved, and starts over when you leave or refresh the page. Your creature, your Avrae character and everything else are not modified.
			</li>
		</ul>
	</details>
</template>

<style scoped lang="less">
summary {
	width: fit-content;
	cursor: pointer;
}

ul {
	display: flex;
	flex-direction: column;
	gap: 0.5rem;
	max-width: 75ch;
	margin-top: 0.5rem;
	padding-left: 1.5rem;
}
</style>
