Box(Modifier.clickable {
    haptics.performHapticFeedback(HapticFeedbackType.LongPress)
    onOpen()
})
Box(Modifier.combinedClickable(onClick = onOpen, onLongClick = {
    haptics.performHapticFeedback(HapticFeedbackType.LongPress)
}))
